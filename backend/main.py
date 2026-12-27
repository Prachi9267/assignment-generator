from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from ai_service import solve_assignment

# ---------------------------------------------------------
# CREATE FASTAPI APPLICATION
# ---------------------------------------------------------

app = FastAPI(
    title="Assignment Generator API",
    description="AI-powered assignment answer generator",
    version="1.0.0",
)


# ---------------------------------------------------------
# CORS CONFIGURATION
# ---------------------------------------------------------

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------
# FILE CONFIGURATION
# ---------------------------------------------------------

MAX_FILE_SIZE = 20 * 1024 * 1024  # 20 MB

ALLOWED_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png", ".webp", ".docx"}


# ---------------------------------------------------------
# HEALTH CHECK
# ---------------------------------------------------------


@app.get("/")
def home():
    return {"message": "Assignment Generator API is running"}


@app.get("/health")
def health():
    return {"status": "healthy"}


# ---------------------------------------------------------
# GENERATE ASSIGNMENT ANSWERS
# ---------------------------------------------------------


@app.post("/generate-answers")
async def generate_answers(
    file: UploadFile = File(...),
    subject: str = Form("General"),
    academic_level: str = Form("College"),
    answer_length: str = Form("Medium"),
):

    filename = file.filename or ""

    # Check file extension
    extension = "." + filename.split(".")[-1].lower()

    if extension not in ALLOWED_EXTENSIONS:

        raise HTTPException(
            status_code=400,
            detail="Only PDF, JPG, JPEG, PNG and WEBP files are supported.",
        )

    # Read file with a size limit
    file_bytes = await file.read(MAX_FILE_SIZE + 1)

    if len(file_bytes) > MAX_FILE_SIZE:

        raise HTTPException(status_code=413, detail="File size cannot exceed 20 MB.")

    if not file_bytes:

        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    try:

        result = solve_assignment(
            file_bytes=file_bytes,
            filename=filename,
            subject=subject,
            academic_level=academic_level,
            answer_length=answer_length,
        )

        return result

    except ValueError as error:

        raise HTTPException(status_code=400, detail=str(error))

    except Exception as error:

        print("Assignment generation error:", type(error).__name__, str(error))

        raise HTTPException(
            status_code=502,
            detail="Unable to generate answers. Please check the API configuration and try again.",
        )

    finally:

        await file.close()
