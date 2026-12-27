import base64
import json
import mimetypes
import os
from io import BytesIO

from dotenv import load_dotenv
from docx import Document
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.table import Table
from docx.text.paragraph import Paragraph
from openai import OpenAI

load_dotenv()

MODEL = os.getenv("OPENAI_MODEL", "gpt-4o")
MAX_DOCX_CHARACTERS = 100000


def get_client():
    """Create the OpenAI client using the backend API key."""
    api_key = os.getenv("OPENAI_API_KEY")
    if not api_key:
        raise RuntimeError(
            "OPENAI_API_KEY is missing. Add it to your backend .env file."
        )
    return OpenAI(api_key=api_key)


def extract_docx_text(file_bytes):
    """Extract paragraphs and tables from a DOCX file in document order."""
    try:
        document = Document(BytesIO(file_bytes))
    except Exception as error:
        raise ValueError(
            "Unable to read this Word document. Please upload a valid .docx file."
        ) from error

    content = []
    for block in document.element.body.iterchildren():
        if isinstance(block, CT_P):
            text = Paragraph(block, document).text.strip()
            if text:
                content.append(text)
        elif isinstance(block, CT_Tbl):
            lines = [
                " | ".join(cell.text.strip().replace("\n", " ") for cell in row.cells)
                for row in Table(block, document).rows
            ]
            if lines:
                content.append("TABLE:\n" + "\n".join(lines))

    full_text = "\n\n".join(content).strip()
    if not full_text:
        raise ValueError("No readable text was found in the Word document.")
    if len(full_text) > MAX_DOCX_CHARACTERS:
        raise ValueError(
            "The Word document contains too much text. "
            "Please upload a smaller document."
        )
    return full_text


SYSTEM_INSTRUCTIONS = """
You solve academic assignments. Your answers are displayed on a ruled
notebook page and must read like a good student's handwritten solutions.

UNDERSTANDING THE ASSIGNMENT
- Read the whole file and answer every question and sub-question.
- Keep the original numbering and order. question_number holds only the
  number or label, such as "1" or "2a", without "Q".

WRITING STYLE
- Write full, well explained answers. Skip filler and repetition.
- No # headings. Use bold subheadings where they help.
- Numericals: given data, formula, substitution and result, each step on
  its own line with a blank line between them.
- Comparisons: a table, followed by a short explanation.
- Theory: a 2-3 sentence introduction, then 5-7 points of 2-3 sentences
  each, with an example.
- Never write a conclusion or summary section.
- Programming: a short approach, then complete code in a code block.

CAPITALISATION
- Use normal sentence case. Write acronyms and product names with their
  standard capitals (API, SaaS, PaaS, IaaS, AWS), including in tables and
  diagram labels.

MATHS
- Never use LaTeX or dollar signs; the page cannot display them.
- Use plain Unicode such as √, ², ×, Σ, log₂ and write fractions as a/b.

DIAGRAMS
- Add one only where it helps. Keep it like a student's sketch: flowchart
  TD, at most 6 boxes, labels of 1-3 words.
- Use valid Mermaid code when possible, otherwise describe it and set mermaid_code to null.

ACCURACY
- Check every calculation. Correctness comes first.
- Do not invent missing information. Say clearly when a question is
  unreadable or incomplete.

Return the result strictly in the required JSON structure.
"""

LENGTH_INSTRUCTIONS = {
    "Short": "All working steps. Theory: 100-150 words per question.",
    "Medium": "All working with reasons. Theory: 250-350 words per question.",
    "Long": "Detailed, with examples. Theory: 450-600 words per question.",
}

DIAGRAM_SCHEMA = {
    "type": "object",
    "properties": {
        "description": {"type": "string"},
        "diagram_type": {
            "type": "string",
            "enum": ["flowchart", "sequence", "class", "other"],
        },
        "mermaid_code": {"type": ["string", "null"]},
    },
    "required": ["description", "diagram_type", "mermaid_code"],
    "additionalProperties": False,
}

QUESTION_SCHEMA = {
    "type": "object",
    "properties": {
        "question_number": {"type": "string"},
        "question_text": {"type": "string"},
        "answer_markdown": {"type": "string"},
        "needs_diagram": {"type": "boolean"},
        "diagrams": {"type": "array", "items": DIAGRAM_SCHEMA},
    },
    "required": [
        "question_number",
        "question_text",
        "answer_markdown",
        "needs_diagram",
        "diagrams",
    ],
    "additionalProperties": False,
}

ANSWER_SCHEMA = {
    "type": "object",
    "properties": {
        "assignment_title": {"type": "string"},
        "subject_detected": {"type": "string"},
        "questions": {"type": "array", "items": QUESTION_SCHEMA},
    },
    "required": ["assignment_title", "subject_detected", "questions"],
    "additionalProperties": False,
}


def solve_assignment(
    file_bytes,
    filename,
    subject="General",
    academic_level="College",
    answer_length="Medium",
):
    """Accept a PDF, DOCX or image and return structured answers."""
    extension = os.path.splitext(filename)[1].lower()
    images = {".jpg", ".jpeg", ".png", ".webp"}

    if extension not in {".pdf", ".docx", *images}:
        raise ValueError("Unsupported file format.")
    if not file_bytes:
        raise ValueError("The uploaded file is empty.")

    client = get_client()
    uploaded_file_id = None

    try:
        if extension == ".pdf":
            uploaded_file = client.files.create(
                file=(filename, file_bytes, "application/pdf"), purpose="user_data"
            )
            uploaded_file_id = uploaded_file.id
            file_content = {
                "type": "input_file",
                "file_id": uploaded_file_id,
                "detail": "high",
            }
        elif extension == ".docx":
            file_content = {
                "type": "input_text",
                "text": "Content of the uploaded Word assignment:\n\n"
                + extract_docx_text(file_bytes),
            }
        else:
            mime_type = mimetypes.guess_type(filename)[0]
            if not mime_type:
                raise ValueError("Unable to identify image type.")
            encoded = base64.b64encode(file_bytes).decode("utf-8")
            file_content = {
                "type": "input_image",
                "image_url": f"data:{mime_type};base64,{encoded}",
                "detail": "high",
            }

        length = LENGTH_INSTRUCTIONS.get(answer_length, LENGTH_INSTRUCTIONS["Medium"])
        user_prompt = f"""
Answer all the questions in the uploaded assignment.
Subject: {subject}
Academic level: {academic_level}
Answer length: {length}
"""

        response = client.responses.create(
            model=MODEL,
            instructions=SYSTEM_INSTRUCTIONS,
            input=[
                {
                    "role": "user",
                    "content": [
                        file_content,
                        {"type": "input_text", "text": user_prompt},
                    ],
                }
            ],
            text={
                "format": {
                    "type": "json_schema",
                    "name": "assignment_answers",
                    "strict": True,
                    "schema": ANSWER_SCHEMA,
                }
            },
            max_output_tokens=16000,
            store=False,
        )

        if response.status == "incomplete":
            raise ValueError(
                "The assignment is too long to solve in one go. "
                "Please split it into smaller files."
            )
        if response.status != "completed":
            raise RuntimeError(
                f"OpenAI response was not completed. Status: {response.status}"
            )
        if not response.output_text:
            raise RuntimeError("OpenAI returned an empty response.")

        return json.loads(response.output_text)

    finally:
        # Delete the temporary PDF upload
        if uploaded_file_id:
            try:
                client.files.delete(uploaded_file_id)
            except Exception as error:
                print("Warning: Could not delete temporary OpenAI file:", error)
