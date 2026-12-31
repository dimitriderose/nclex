#!/usr/bin/env python3
"""Extracts the textbook text the backend searches and quotes from the EPUB files.

    git lfs pull --include="docs/books/epubs/*"
    python3 docs/books/extract-text.py

Writes backend/src/main/resources/textbook/chapters.jsonl.gz. Run it again when a book is replaced.
Needs no packages. Each line is one numbered section of a book:

    book, href (the file in the EPUB), title ("6.7 Cardiac Glycosides"), part (the chapter it is in),
    kind ("section", or "scenario" for client scenarios and exercises), text (one paragraph per line)
"""
import gzip
import json
import re
import sys
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[2]
EPUBS = ROOT / "docs/books/epubs"
OUT = ROOT / "backend/src/main/resources/textbook/chapters.jsonl.gz"

BOOKS = {
    "pharmacology": "Nursing-Pharmacology-",
    "fundamentals": "Nursing-Fundamentals-",
    "skills": "Nursing-Skills-",
    "mentalhealth": "Nursing-Mental-Health-",
    "management": "Nursing-Management-",
    "advancedskills": "Nursing-Advanced-Skills-",
    "healthalterations": "Health-Alterations-",
    "healthpromotion": "Nursing-Health-Promotion-",
}

OPF = "{http://www.idpf.org/2007/opf}"
VOID = {"img", "br", "hr", "input", "link", "meta", "col", "source", "wbr"}
BLOCK = {"p", "div", "li", "ul", "ol", "table", "tr", "h1", "h2", "h3", "h4", "h5", "h6",
         "blockquote", "section", "figure", "dl", "dt", "dd", "br"}
SKIPPED_TAGS = {"script", "style", "head", "figcaption", "iframe"}
# Footnotes and image credits are references, not teaching text.
SKIPPED_CLASSES = {"footnotes", "footnote", "wp-caption-text", "chapter-author", "chapter-number", "chapter-title",
                   "h5p", "interactive-content", "wp-nocaption"}

NUMBERED = re.compile(r"^(\d+\.\d+)\.?\s+(.+)$")
SCENARIO = re.compile(r"learning activit|spotlight (application|activity)|putting it (all )?together", re.I)
# Sections with nothing to teach from: forms, video lists, glossaries, and advice on finding a job.
LEFT_OUT = re.compile(r"supplementary video|sample documentation|^\d+\.\d+ (rn role|preparing for the nclex|obtaining your"
                      r"|applying for a nursing position|nclex next generation|nursing education and the nclex|glossary)", re.I)
NOISE = re.compile(r"interactive H5P element|Answers to .Learning Activities|Answers to interactive|unlimited number of times"
                   r"|is licensed under|^Interactive Activit|^Media Attributions|^View the|^Watch the|^↵|\(Answers to"
                   r"|^Read (each|the) (case study|question) carefully|^Answers to case studies"
                   r"|^\(?(Case Study )?answers are located", re.I)
MIN_CHARS = 400

# Chapters written for practical nurses. The Management book covers the same for registered nurses.
LEFT_OUT_PARTS = {("healthalterations", "Leadership Principles"), ("healthalterations", "Transition to Practice")}

# Facts that went out of date after a book was printed: (book, section, what it says, what to say instead).
# The books in the Library stay as published. Name every change in CONTENT_LICENSE.md.
CORRECTIONS = [
    # Andexxa has not been sold in the US since December 22, 2025.
    ("pharmacology", "6.12", ", and Andexxa is a reversal agent", ""),
    ("pharmacology", "6.12", "Activated charcoal or Andexxa can be used in overdose", "Activated charcoal can be used in overdose"),
]


class Text(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.lines, self.line, self.stack, self.skipped = [], [], [], 0

    def flush(self):
        text = re.sub(r"\s+", " ", "".join(self.line)).strip()
        text = re.sub(r"\s+([.,;:)])", r"\1", text)
        if text.strip("| "):
            self.lines.append(text.strip("| "))
        self.line = []

    def handle_starttag(self, tag, attrs):
        if tag in BLOCK and "td" not in self.stack:
            self.flush()
        if tag in {"td", "th"}:
            self.line.append(" | ")
        elif tag in BLOCK or tag == "br":
            self.line.append(" ")
        if tag in VOID:
            return
        self.stack.append(tag)
        attributes = dict(attrs)
        classes = set((attributes.get("class") or "").split())
        if self.skipped or tag in SKIPPED_TAGS or classes & SKIPPED_CLASSES:
            self.skipped += 1

    def handle_startendtag(self, tag, attrs):
        if tag not in VOID:
            self.handle_starttag(tag, attrs)
            self.handle_endtag(tag)
        else:
            self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if tag in VOID or tag not in self.stack:
            return
        while True:
            closed = self.stack.pop()
            if self.skipped:
                self.skipped -= 1
            if closed == tag:
                break
        if tag in BLOCK and "td" not in self.stack:
            self.flush()

    def handle_data(self, data):
        if not self.skipped:
            self.line.append(data)


def text_of(xhtml):
    parser = Text()
    parser.feed(xhtml[xhtml.index("<body"):])
    parser.flush()
    return "\n".join(line for line in parser.lines if not NOISE.search(line))


def plain(fragment):
    parser = Text()
    parser.feed(fragment)
    parser.flush()
    return " ".join(parser.lines)


def corrected(book, number, text):
    for in_book, section, printed, now in CORRECTIONS:
        if (in_book, section) == (book, number):
            if printed not in text:
                sys.exit(f"{book} {section} no longer says \"{printed}\": check whether CORRECTIONS still needs it")
            text = text.replace(printed, now)
    return text


def sections(key, path):
    archive = zipfile.ZipFile(path)
    container = archive.read("META-INF/container.xml").decode()
    opf_path = re.search(r'full-path="([^"]+)"', container)[1]
    base = opf_path.rpartition("/")[0]
    opf = ElementTree.fromstring(archive.read(opf_path))
    files = {item.get("id"): item.get("href") for item in opf.iter(OPF + "item")}
    part = ""
    for ref in opf.iter(OPF + "itemref"):
        href = files[ref.get("idref")]
        if not re.match(r"(part|chapter)-", href):
            continue
        xhtml = archive.read(f"{base}/{href}" if base else href).decode()
        heading = re.search(r"<h1[^>]*>(.*?)</h1>", xhtml, re.S)
        title = plain(heading[1]) if heading else ""
        if href.startswith("part-"):
            part = re.sub(r"^Chapter \d+\s*([-:]\s*)?", "", title)
            continue
        numbered = NUMBERED.match(title)
        if not numbered or LEFT_OUT.search(title) or (key, part) in LEFT_OUT_PARTS:
            continue
        text = corrected(key, numbered[1], text_of(xhtml))
        if len(text) < MIN_CHARS:
            continue
        yield {"book": key, "href": href, "title": f"{numbered[1]} {numbered[2]}", "part": part,
               "kind": "scenario" if SCENARIO.search(title) else "section", "text": text}


def main():
    rows = []
    for key, prefix in BOOKS.items():
        path = next(EPUBS.glob(prefix + "*.epub"))
        if path.stat().st_size < 1000:
            sys.exit(f"{path.name} is a Git LFS pointer. Run: git lfs pull --include='docs/books/epubs/*'")
        rows.extend(sections(key, path))
    data = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode()
    # No timestamp or file name, so the same books give the same bytes.
    with open(OUT, "wb") as out, gzip.GzipFile(filename="", mode="wb", fileobj=out, mtime=0) as packed:
        packed.write(data)
    print(f"{len(rows)} sections, {len(data):,} bytes of text, {OUT.stat().st_size:,} packed")


if __name__ == "__main__":
    main()
