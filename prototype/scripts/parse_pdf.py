"""
BISVEDA Sovereign Document Parsing Engine
L2 Ingestion & Document Intelligence (§7.1-§7.3)

Capabilities:
- Digital PDF layout & table extraction (PyMuPDF)
- Scanned PDF & Corrupted Font OCR (RapidOCR onnxruntime)
- DOCX parsing (OpenXML paragraphs & tables)
- TXT, CSV, Markdown parsing
- Table structure preservation (Markdown tables + structured 2D matrix)
- Heading & Clause hierarchy detection (1, 1.1, 1.1.1, Annex A, Table N, Figure N)
- Repetitive Header & Footer removal across pages
- Multi-column reading order preservation
- Technical formula & symbol preservation
- Full page provenance tracking
"""

import sys
import json
import re
import os
import io
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter

try:
    import fitz  # PyMuPDF
except ImportError:
    print("[-] PyMuPDF is not installed. Run: pip install pymupdf", file=sys.stderr)
    fitz = None

_rapid_ocr_instance = None

def get_ocr():
    global _rapid_ocr_instance
    if _rapid_ocr_instance is None:
        try:
            from rapidocr_onnxruntime import RapidOCR
            _rapid_ocr_instance = RapidOCR()
        except Exception as e:
            _rapid_ocr_instance = False
    return _rapid_ocr_instance if _rapid_ocr_instance is not False else None


# ─── Enhanced mode (R2.3): text-quality check and column-aware reading order ──
# Used only by the ingestion worker (parse_pdf_json.py --enhanced). kb:build keeps
# the original behaviour so the current knowledge base stays reproducible (TD-14).

_COMMON_WORDS = set("""
the of and to in a for be shall is as by with on or that at from are which not this an it when than per
each all may should test tested standard specimen sample its under after before between any other such
been have has used use specified given accordance method clause table figure part see also no into where
""".split())


def common_word_ratio(text):
    """Share of Latin words that are common English function words. Normal text: ~0.25-0.45.
    Text from a broken font mapping is letters in the wrong order, so the ratio collapses to ~0.
    Returns None when there are too few Latin words to judge (e.g. a Hindi page)."""
    words = re.findall(r"[A-Za-z]{2,}", text)
    if len(words) < 30:
        return None
    common = sum(1 for w in words if w.lower() in _COMMON_WORDS)
    return common / len(words)


_CLAUSE_NUM_RE = re.compile(r"^\s*(\d{1,2}(?:\.\d{1,2}){1,4})\s+[A-Z]", re.M)


def clause_inversions(text):
    """How often a clause number is lower than the one before it (0 = numbers read in order)."""
    nums = [tuple(int(x) for x in m.group(1).split(".")) for m in _CLAUSE_NUM_RE.finditer(text)]
    return sum(1 for a, b in zip(nums, nums[1:]) if b < a)


def column_ordered_text(page):
    """Returns (text, is_two_column) for the page's native text blocks. See order_blocks_by_column."""
    try:
        blocks = [b for b in page.get_text("blocks") if len(b) >= 7 and b[6] == 0 and b[4].strip()]
    except Exception:
        return None, False
    return order_blocks_by_column(blocks, page.rect.width)


def order_blocks_by_column(blocks, width):
    """blocks: (x0, y0, x1, y1, text, ...). On a clear two-column layout, reads the left column then
    the right column between full-width blocks. Returns (text, is_two_column)."""
    if len(blocks) < 6:
        return None, False
    left = [b for b in blocks if b[2] <= width * 0.52]
    right = [b for b in blocks if b[0] >= width * 0.48]
    span = [b for b in blocks if b not in left and b not in right]
    chars = lambda bs: sum(len(b[4]) for b in bs)
    total = max(chars(blocks), 1)
    two_col = (
        len(left) >= 3 and len(right) >= 3
        and chars(left) > 0.2 * total and chars(right) > 0.2 * total
        and chars(left) + chars(right) > 0.6 * total
    )
    if not two_col:
        return None, False
    out = []
    pending_left = sorted(left, key=lambda b: (b[1], b[0]))
    pending_right = sorted(right, key=lambda b: (b[1], b[0]))
    for s in sorted(span, key=lambda b: b[1]):
        out += [b[4] for b in pending_left if b[1] < s[1]]
        out += [b[4] for b in pending_right if b[1] < s[1]]
        pending_left = [b for b in pending_left if b[1] >= s[1]]
        pending_right = [b for b in pending_right if b[1] >= s[1]]
        out.append(s[4])
    out += [b[4] for b in pending_left] + [b[4] for b in pending_right]
    return "\n".join(t.rstrip("\n") for t in out) + "\n", True


# ─── Text-layer quality (T19) ─────────────────────────────────────────────────
# A scanned page can carry a hidden text layer written by a weak OCR ("cl4u.se 5.1"). The score is the share of
# Latin-script words that do not look like words: a three-letter sequence that never occurs in clean English, or
# stray symbols, digits or capitals inside a word. Devanagari, numbers and formulas are not counted, so a page is
# never called poor for lacking English words.
#
# text_trigrams.txt holds the letter trigrams of the words (3+ letters) on the born-digital pages of this
# project's own PDFs (mainly IS 9873 Parts 1 and 3). Measured over the project PDFs (pages with 20+ words):
# born-digital pages score 0.07 at most, and 133 of 138 score below 0.02; the scanned slips known to be garbled
# (IS 4151 pages 4 and 5) score 0.21 and 0.34. 0.15 sits in that gap.
POOR_TEXT_SCORE = 0.15

_EDGE_PUNCT = "()[]{}.,;:!?'\"‘’“”-—–―*…•·"
_trigrams = None


def text_score(text):
    """Returns (score, words, odd_words). score is None when there are too few words to judge."""
    global _trigrams
    if _trigrams is None:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "text_trigrams.txt"), encoding="utf-8") as f:
            _trigrams = set(f.read().split())
    words = odd = 0
    for token in text.split():
        core = token.strip(_EDGE_PUNCT)
        if not re.search(r"[A-Za-z]", core) and "\ufffd" not in core:
            continue
        parts = [x for x in re.split(r"[-/—–―().,;:'’‘\"“”&|\[\]]+", core) if x]
        if not parts:
            continue
        words += 1
        # A full stop or comma inside a word, or a number ending in a letter ("6.s").
        bad = bool(re.search(r"[a-z][.,;][a-z]{2}|[A-Za-z],[A-Za-z]|\d\.[a-z]\b", core)) and not re.search(r"www\.|\.(com|org|in)\b", core)
        for part in parts:
            if re.search(r"[^A-Za-z0-9%°+=×]", part) and not re.fullmatch(r"[^\x00-\x7f]+|[µμ°×].*", part):
                bad = True
            elif re.search(r"[A-Za-z]\d+[A-Za-z]|[a-z][A-Z]", part):
                bad = True
            elif len(part) >= 3 and part.isascii() and part.isalpha():
                w = "^" + part.lower() + "$"
                bad = bad or any(w[i:i + 3] not in _trigrams for i in range(len(w) - 2))
        odd += bad
    return (odd / words if words >= 20 else None), words, odd


def read_image(engine, page, dpi, thicken, enhanced):
    """OCR of one rendered page. Returns (text, confidence, layout, unread_lines) or None when nothing was read."""
    min_confidence = 0.5
    if enhanced:
        # The reader's per-line "upside down" check turns some upright lines over, reads gibberish and drops
        # them (a whole line of IS 1417 Amendment No. 2, clause 6.2). Scanned pages here are upright.
        engine.use_angle_cls = False
    if thicken:
        # Thickens thin scanned strokes, which the recogniser otherwise misreads (e.g. "6.6" as "6.s").
        import cv2
        import numpy as np
        pix = page.get_pixmap(dpi=dpi, colorspace=fitz.csGRAY)
        grey = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width)
        res, _ = engine(cv2.cvtColor(cv2.erode(grey, np.ones((thicken, thicken), np.uint8)), cv2.COLOR_GRAY2BGR), text_score=0.0)
    else:
        pix = page.get_pixmap(dpi=dpi)
        res, _ = engine(pix.tobytes("png"), text_score=0.0)
    found = res or []
    res = [line for line in found if float(line[2]) >= min_confidence]
    if not res:
        return None
    # Lines that were seen but not read well enough to keep. Short ones are mostly list letters and specks.
    unread = sum(1 for line in found if float(line[2]) < min_confidence and len(line[1].strip()) >= 6)
    text = "\n".join(line[1] for line in res)
    layout = None
    if enhanced:
        # Same column check on the OCR line boxes (RapidOCR reads across both columns).
        boxes = []
        for line in res:
            xs = [pt[0] for pt in line[0]]
            ys = [pt[1] for pt in line[0]]
            boxes.append((min(xs), min(ys), max(xs), max(ys), line[1] + "\n"))
        ordered, two_col = order_blocks_by_column(boxes, pix.width)
        if two_col and ordered:
            layout = "two_column"
            if clause_inversions(ordered) < clause_inversions(text):
                text = ordered
                layout = "two_column_reordered"
    confidences = [float(line[2]) for line in res if len(line) > 2]
    return text, (sum(confidences) / len(confidences) if confidences else 0.85), layout, unread


# ─── Formatting & Table Helpers ──────────────────────────────────────────────

def format_table_as_markdown(headers, rows):
    """Formats 2D table grid into standard Markdown table."""
    if not headers and not rows:
        return ""
    all_rows = []
    if headers:
        all_rows.append([str(c or "").replace("\n", " ").strip() for c in headers])
    for r in rows:
        all_rows.append([str(c or "").replace("\n", " ").strip() for c in r])

    if not all_rows:
        return ""

    num_cols = max(len(r) for r in all_rows)
    padded = [r + [""] * (num_cols - len(r)) for r in all_rows]

    header_row = padded[0]
    sep_row = ["---"] * num_cols
    body_rows = padded[1:]

    lines = []
    lines.append("| " + " | ".join(header_row) + " |")
    lines.append("| " + " | ".join(sep_row) + " |")
    for row in body_rows:
        lines.append("| " + " | ".join(row) + " |")

    return "\n".join(lines)


# ─── Header / Footer Filter ──────────────────────────────────────────────────

def remove_repetitive_headers_footers(pages_text_list, counted_texts=None):
    """
    Identifies recurring header and footer lines that appear across > 30% of pages
    at the start or end of a page and strips them from the body text.
    """
    if len(pages_text_list) <= 2:
        return pages_text_list

    top_candidates = Counter()
    bottom_candidates = Counter()

    for text in counted_texts or pages_text_list:
        lines = [l.strip() for l in text.splitlines() if l.strip()]
        if len(lines) >= 3:
            for l in lines[:3]:
                if len(l) < 120 and not re.match(r"^\d+(\.\d+)*\s+[A-Z]", l):
                    top_candidates[l] += 1
            for l in lines[-3:]:
                if len(l) < 80:
                    bottom_candidates[l] += 1

    threshold = max(2, len(pages_text_list) * 0.3)
    repetitive_headers = {l for l, c in top_candidates.items() if c >= threshold}
    repetitive_footers = {l for l, c in bottom_candidates.items() if c >= threshold}

    repetitive_headers.update({
        "BUREAU OF INDIAN STANDARDS",
        "MANAK BHAVAN, 9 BAHADUR SHAH ZAFAR MARG",
        "NEW DELHI 110002",
        "NEW DELHI-110002",
        "INDIAN STANDARD",
    })

    cleaned_pages = []
    for text in pages_text_list:
        lines = text.splitlines()
        cleaned_lines = []
        for l in lines:
            s = l.strip()
            if s in repetitive_headers or s in repetitive_footers:
                continue
            if re.match(r"^\d{1,4}$", s) and len(cleaned_lines) < 2:
                continue
            cleaned_lines.append(l)
        cleaned_pages.append("\n".join(cleaned_lines))

    return cleaned_pages


# ─── Clause & Heading Detector ───────────────────────────────────────────────

CLAUSE_PATTERNS = [
    re.compile(r"^(\d+(?:\.\d+)*)\s+(.+)$"),
    re.compile(r"^(?:CLAUSE|SECTION)\s+(\d+(?:\.\d+)*)\s*[-:]?\s*(.*)$", re.IGNORECASE),
    re.compile(r"^(ANNEX\s+[A-Z](?:\s*\([^)]+\))?)\s*[-:]?\s*(.*)$", re.IGNORECASE),
    re.compile(r"^(Table\s+\d+(?:\s*\([^)]+\))?)\s*[-:]?\s*(.*)$", re.IGNORECASE),
    re.compile(r"^(Figure\s+\d+(?:\s*\([^)]+\))?)\s*[-:]?\s*(.*)$", re.IGNORECASE),
]

def extract_headings(text):
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    headings = []
    for line in lines:
        for pat in CLAUSE_PATTERNS:
            m = pat.match(line)
            if m:
                headings.append(line[:100])
                break
        else:
            if re.match(r"^[A-Z\s]{4,60}$", line) and len(line) < 60:
                headings.append(line)
    return headings[:15]


# ─── Multi-Format Handlers ───────────────────────────────────────────────────

def extract_docx_data(file_path_or_bytes):
    try:
        if isinstance(file_path_or_bytes, bytes):
            file_obj = io.BytesIO(file_path_or_bytes)
        else:
            file_obj = file_path_or_bytes

        with zipfile.ZipFile(file_obj) as z:
            xml_content = z.read("word/document.xml")
            root = ET.fromstring(xml_content)
            ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}

            paragraphs = []
            tables = []

            for tbl in root.findall(".//w:tbl", ns):
                table_rows = []
                for tr in tbl.findall(".//w:tr", ns):
                    row_cells = []
                    for tc in tr.findall(".//w:tc", ns):
                        cell_text = "".join([node.text for node in tc.findall(".//w:t", ns) if node.text])
                        row_cells.append(cell_text.strip())
                    if row_cells:
                        table_rows.append(row_cells)
                if table_rows:
                    md_table = format_table_as_markdown(table_rows[0], table_rows[1:])
                    tables.append(table_rows)
                    paragraphs.append("\n" + md_table + "\n")

            for p in root.findall(".//w:p", ns):
                texts = [node.text for node in p.findall(".//w:t", ns) if node.text]
                if texts:
                    paragraphs.append("".join(texts))

            full_text = "\n".join(paragraphs)
            pages = []
            page_size = 2500
            for idx, pos in enumerate(range(0, max(len(full_text), 1), page_size)):
                page_text = full_text[pos:pos+page_size]
                headings = extract_headings(page_text)
                pages.append({
                    "pageNumber": idx + 1,
                    "text": page_text,
                    "charCount": len(page_text),
                    "headings": headings,
                    "tables": tables[:2] if idx == 0 else [],
                    "isOcr": False
                })

            std_match = re.search(r"\bIS\s*(\d{2,6}(?:\s*(?:\([^)]+\)|Part\s*\d+))?(?:\s*:\s*\d{4})?)", full_text, re.I)
            detected_standard = re.sub(r"\s+", " ", std_match.group(0)).strip() if std_match else None

            title_match = re.search(r"(?:SPECIFICATION|STANDARD|CODE OF PRACTICE|GUIDELINES?|SAFETY OF|REQUIREMENTS FOR)\s*(?:FOR|ON)?\s*([^\n\r]{10,120})", full_text, re.I)
            detected_title = title_match.group(0).strip()[:120] if title_match else None

            return {
                "totalPages": len(pages),
                "totalChars": len(full_text),
                "detectedStandardNumber": detected_standard,
                "detectedTitle": detected_title,
                "isOcrDoc": False,
                "meanOcrQuality": 1.0,
                "pages": pages
            }
    except Exception as e:
        return None


def extract_image_data(img_path_or_bytes):
    """Direct OCR on an image file using RapidOCR."""
    ocr = get_ocr()
    if not ocr:
        raise RuntimeError("RapidOCR is not available for image document processing")

    if isinstance(img_path_or_bytes, bytes):
        img_bytes = img_path_or_bytes
    else:
        with open(img_path_or_bytes, "rb") as f:
            img_bytes = f.read()

    result, elapse = ocr(img_bytes)
    if result:
        extracted_lines = [line[1] for line in result]
        full_text = "\n".join(extracted_lines)
        confidences = [float(line[2]) for line in result if len(line) > 2]
        mean_quality = sum(confidences) / len(confidences) if confidences else 0.85
    else:
        full_text = ""
        mean_quality = 0.0

    headings = extract_headings(full_text)
    std_match = re.search(r"\bIS\s*(\d{2,6}(?:\s*(?:\([^)]+\)|Part\s*\d+))?(?:\s*:\s*\d{4})?)", full_text, re.I)
    title_match = re.search(r"(?:SPECIFICATION|STANDARD|CODE OF PRACTICE|GUIDELINES?|SAFETY OF|REQUIREMENTS FOR)\s*(?:FOR|ON)?\s*([^\n\r]{10,120})", full_text, re.I)

    return {
        "totalPages": 1,
        "totalChars": len(full_text),
        "detectedStandardNumber": re.sub(r"\s+", " ", std_match.group(0)).strip() if std_match else None,
        "detectedTitle": title_match.group(0).strip()[:120] if title_match else None,
        "isOcrDoc": True,
        "meanOcrQuality": round(mean_quality, 2),
        "pages": [{
            "pageNumber": 1,
            "text": full_text,
            "charCount": len(full_text),
            "headings": headings,
            "tables": [],
            "isOcr": True,
            "ocrQuality": round(mean_quality, 2)
        }]
    }


def extract_pdf_data(pdf_path_or_bytes, enhanced=False):
    """
    High-fidelity PDF processing using PyMuPDF + RapidOCR.
    - Native digital text layout extraction
    - Automatic table extraction via page.find_tables()
    - Scanned/low-text/corrupted font page OCR fallback via RapidOCR
    - Repetitive header & footer detection
    """
    if isinstance(pdf_path_or_bytes, str):
        lower = pdf_path_or_bytes.lower()
        if lower.endswith(".docx"):
            res = extract_docx_data(pdf_path_or_bytes)
            if res: return res
        elif lower.endswith((".png", ".jpg", ".jpeg", ".webp")):
            return extract_image_data(pdf_path_or_bytes)
    elif isinstance(pdf_path_or_bytes, bytes):
        if pdf_path_or_bytes.startswith(b"PK\x03\x04"):
            res = extract_docx_data(pdf_path_or_bytes)
            if res: return res
        elif pdf_path_or_bytes.startswith((b"\x89PNG", b"\xff\xd8\xff", b"RIFF")):
            return extract_image_data(pdf_path_or_bytes)

    import fitz  # PyMuPDF

    if isinstance(pdf_path_or_bytes, bytes):
        doc = fitz.open(stream=pdf_path_or_bytes, filetype="pdf")
    else:
        doc = fitz.open(pdf_path_or_bytes)

    pages = []
    raw_texts = []
    counted_texts = []
    ocr_pages_count = 0
    ocr_quality_sum = 0.0
    ocr_engine = None

    for page_num in range(len(doc)):
        page = doc[page_num]
        
        # 1. Native digital text extraction
        native_text = page.get_text("text") or ""
        page_layout = "single"
        if enhanced:
            ordered, is_two_col = column_ordered_text(page)
            if is_two_col and ordered:
                page_layout = "two_column"
                # Archive.org text layers are usually already in column order; switch only when the
                # column order reads clause numbers in order more often than the native order does.
                if clause_inversions(ordered) < clause_inversions(native_text):
                    native_text = ordered
                    page_layout = "two_column_reordered"
        page_tables = []
        md_tables = []

        # 2. Extract structured tables
        try:
            tabs = page.find_tables()
            if tabs and tabs.tables:
                for t in tabs.tables:
                    extracted = t.extract()
                    if extracted and len(extracted) >= 2:
                        page_tables.append(extracted)
                        md_t = format_table_as_markdown(extracted[0], extracted[1:])
                        if md_t:
                            md_tables.append(md_t)
        except Exception:
            pass

        # 3. Check if page is scanned OR has corrupted fonts (low alphanumeric ratio)
        alnum_count = len(re.findall(r"[a-zA-Z0-9\u0900-\u097F]", native_text))
        alnum_ratio = alnum_count / max(len(native_text), 1)
        is_scanned_or_corrupted = (len(native_text.strip()) < 60) or (len(native_text.strip()) > 100 and alnum_ratio < 0.35)
        word_ratio = common_word_ratio(native_text) if enhanced else None
        ocr_reason = None
        if len(native_text.strip()) < 60:
            ocr_reason = "little_text"
        elif is_scanned_or_corrupted:
            ocr_reason = "low_alnum"
        elif enhanced and len(native_text.strip()) > 200 and word_ratio is not None and word_ratio < 0.05:
            ocr_reason = "garbled_words"
            is_scanned_or_corrupted = True

        final_page_text = native_text
        page_is_ocr = False
        page_ocr_quality = 1.0

        # 3b. A text layer that is there but reads badly: also read the image, and keep the better of the two.
        layer_score = ocr_score = None
        unread_lines = 0
        layer_words = layer_odd = 0
        if enhanced:
            layer_score, layer_words, layer_odd = text_score(native_text)
        poor_layer = not is_scanned_or_corrupted and layer_score is not None and layer_score > POOR_TEXT_SCORE
        # Header and footer lines are counted on what the page held before this step, so that replacing one
        # page's text cannot change any other page.
        counted_text = native_text + ("\n\n### Extracted Tables:\n" + "\n\n".join(md_tables) if md_tables else "")

        if is_scanned_or_corrupted or poor_layer:
            if ocr_engine is None:
                ocr_engine = get_ocr()
            if ocr_engine:
                try:
                    best = None
                    if poor_layer:
                        scored = []
                        # Thickened strokes first. The plain reading costs as much again, so it is made only
                        # when the first one still scores badly or leaves much of the page unread.
                        for dpi, thicken in ((300, 3), (200, 0)):
                            r = read_image(ocr_engine, page, dpi, thicken, enhanced)
                            if not r:
                                continue
                            score, words, odd = text_score(r[0])
                            if score is not None:
                                scored.append((score, words - odd, r))
                            if score is not None and score <= POOR_TEXT_SCORE and words - odd >= 0.8 * (layer_words - layer_odd):
                                break
                        if scored:
                            # A reading that scores well only by leaving much of the page unread is not better.
                            most = max([layer_words - layer_odd] + [x[1] for x in scored])
                            full = [x for x in scored if x[1] >= 0.8 * most]
                            ocr_score, _, reading = min(full or scored, key=lambda x: x[0])
                            # Strictly better: a tie keeps the layer.
                            if full and ocr_score < layer_score:
                                best = reading
                                ocr_reason = "poor_text_layer"
                                # Tables taken from the rejected layer would bring its errors back.
                                page_tables, md_tables = [], []
                    else:
                        best = read_image(ocr_engine, page, 150, 0, enhanced)
                    if best and len(best[0].strip()) > 30:
                        final_page_text = best[0]
                        page_ocr_quality = best[1]
                        page_layout = best[2] or page_layout
                        unread_lines = best[3]
                        page_is_ocr = True
                        ocr_pages_count += 1
                        ocr_quality_sum += page_ocr_quality
                except Exception as ocr_err:
                    # The page keeps its layer; the quality fields below still report it as poor.
                    print(f"OCR failed on page {page_num + 1}: {ocr_err}", file=sys.stderr)

        # Append formatted tables into page text if not already embedded
        if md_tables:
            final_page_text += "\n\n### Extracted Tables:\n" + "\n\n".join(md_tables)

        headings = extract_headings(final_page_text)

        page_record = {
            "pageNumber": page_num + 1,
            "text": final_page_text,
            "charCount": len(final_page_text),
            "headings": headings,
            "tables": page_tables,
            "isOcr": page_is_ocr,
            "ocrQuality": round(page_ocr_quality, 2)
        }
        if enhanced:
            page_record["layout"] = page_layout
            page_record["quality"] = {
                "alnumRatio": round(alnum_ratio, 3),
                "wordRatio": None if word_ratio is None else round(word_ratio, 3),
                "ocrReason": ocr_reason,
                "layerScore": None if layer_score is None else round(layer_score, 3),
                "ocrScore": None if ocr_score is None else round(ocr_score, 3),
                "poorLayer": poor_layer,
                "unreadLines": unread_lines,
                "poorText": (text_score(final_page_text)[0] or 0) > POOR_TEXT_SCORE,
            }
        pages.append(page_record)
        raw_texts.append(final_page_text)
        counted_texts.append(counted_text)

    # 4. Clean repetitive headers and footers across pages
    cleaned_texts = remove_repetitive_headers_footers(raw_texts, counted_texts)
    for idx, clean_t in enumerate(cleaned_texts):
        pages[idx]["text"] = clean_t
        pages[idx]["charCount"] = len(clean_t)

    all_text = "\n".join(cleaned_texts)
    total_chars = len(all_text)
    is_ocr_doc = ocr_pages_count > (len(pages) * 0.4)

    # 5. Extract Standard Number and Title (Check unstripped first pages first!)
    first_pages_raw = "\n".join(raw_texts[:2]) if raw_texts else ""
    std_match = re.search(
        r"\bIS\s*(\d{2,6}(?:\s*(?:\([^)]+\)|Part\s*\d+))?(?:\s*:\s*\d{4})?)",
        first_pages_raw,
        re.IGNORECASE
    )
    if not std_match:
        std_match = re.search(
            r"\bIS\s*(\d{2,6}(?:\s*(?:\([^)]+\)|Part\s*\d+))?(?:\s*:\s*\d{4})?)",
            all_text,
            re.IGNORECASE
        )
    detected_standard = re.sub(r"\s+", " ", std_match.group(0)).strip() if std_match else None

    # Title detection
    title_match = re.search(
        r"(?:Safety of Toys[^\n\r]{0,80}|(?:SPECIFICATION|STANDARD|CODE OF PRACTICE|GUIDELINES?|SAFETY OF|REQUIREMENTS FOR)\s*(?:FOR|ON)?\s*([^\n\r]{10,120}))",
        first_pages_raw,
        re.IGNORECASE
    )
    if not title_match:
        title_match = re.search(
            r"(?:SPECIFICATION|STANDARD|CODE OF PRACTICE|GUIDELINES?|SAFETY OF|REQUIREMENTS FOR)\s*(?:FOR|ON)?\s*([^\n\r]{10,120})",
            all_text,
            re.IGNORECASE
        )
    detected_title = title_match.group(0).strip()[:120] if title_match else None

    # Detect edition year
    edition_year = None
    if detected_standard:
        yr_m = re.search(r":\s*(\d{4})", detected_standard)
        if yr_m: edition_year = yr_m.group(1)
    if not edition_year:
        yr_m = re.search(r"\b(19\d\d|20[0-2]\d)\b", first_pages_raw[:2000])
        if yr_m: edition_year = yr_m.group(1)

    mean_ocr_quality = (ocr_quality_sum / ocr_pages_count) if ocr_pages_count > 0 else 1.0

    return {
        "totalPages": len(pages),
        "totalChars": total_chars,
        "detectedStandardNumber": detected_standard,
        "detectedTitle": detected_title,
        "editionYear": edition_year,
        "isOcrDoc": is_ocr_doc,
        "ocrPagesCount": ocr_pages_count,
        "meanOcrQuality": round(mean_ocr_quality, 2),
        "pages": pages
    }


if __name__ == "__main__":
    if len(sys.argv) > 1:
        file_path = sys.argv[1]
        try:
            result = extract_pdf_data(file_path)
            summary = {
                "totalPages": result["totalPages"],
                "totalChars": result["totalChars"],
                "detectedStandardNumber": result["detectedStandardNumber"],
                "detectedTitle": result["detectedTitle"],
                "editionYear": result.get("editionYear"),
                "isOcrDoc": result["isOcrDoc"],
                "ocrPagesCount": result.get("ocrPagesCount", 0),
                "meanOcrQuality": result["meanOcrQuality"],
                "page1TextSample": result["pages"][0]["text"][:250].replace("\n", " ") if result["pages"] else "",
                "tablesCount": sum(len(p.get("tables", [])) for p in result["pages"])
            }
            print(json.dumps(summary, indent=2))
        except Exception as e:
            print(json.dumps({"error": str(e)}), file=sys.stderr)
            sys.exit(1)
