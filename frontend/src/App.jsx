import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import mermaid from 'mermaid'
import { toCanvas } from 'html-to-image'
import { jsPDF } from 'jspdf'
import './App.css'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000'
const MAX_FILE_SIZE = 20 * 1024 * 1024
const ALLOWED = ['.pdf', '.docx', '.jpg', '.jpeg', '.png', '.webp']
const STUDENT_FIELDS = [
  ['name', 'Name'],
  ['batch', 'Batch'],
  ['enrollment', 'Enrollment no'],
]

const HAND_FONT = 'Cedarville Cursive' // used for diagrams and the header

mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'strict',
  look: 'handDrawn', // needs mermaid 11 or newer
  theme: 'base',
  fontFamily: `'${HAND_FONT}', cursive`,
  themeVariables: {
    fontFamily: `'${HAND_FONT}', cursive`,
    fontSize: '17px',
    background: '#ffffff',
    primaryColor: '#ffffff',
    primaryTextColor: '#27408b',
    primaryBorderColor: '#27408b',
    lineColor: '#27408b',
  },
})

// Rounds a block's height up to whole ruled lines, so text after it stays aligned.
function SnapToRules({ children }) {
  const outer = useRef(null)
  const inner = useRef(null)

  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const rule = parseFloat(getComputedStyle(outer.current).lineHeight)
      const rows = Math.ceil(inner.current.offsetHeight / rule)
      outer.current.style.height = `${rows * rule}px`
    })
    observer.observe(inner.current)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={outer} className="snap">
      <div ref={inner} className="snap-inner">{children}</div>
    </div>
  )
}

const printedI = (text) =>
  String(text).split(/(I)/).map((part, i) =>
    part === 'I' ? <span className="cap-i" key={i}>I</span> : part
  )

// Acronyms that must keep their capitals
const TERMS = ['API', 'APIs', 'SaaS', 'PaaS', 'IaaS', 'AWS', 'HTTP', 'HTTPS', 'VM', 'VMs', 'CPU', 'RAM', 'SQL', 'URL', 'SDK', 'IoT']
const fixCase = (text) =>
  text.replace(/\b[a-z]+\b/gi, (word) =>
    TERMS.find((term) => term.toLowerCase() === word.toLowerCase()) || word
  )

// Wrap words in spans so their tilt varies slightly, the same on every render.
function rehypeHandwriting() {
  return (tree) => {
    let wordIndex = 0

    function hashString(value) {
      let hash = 0
      for (let i = 0; i < value.length; i++) {
        hash = (hash * 31 + value.charCodeAt(i)) | 0
      }
      return Math.abs(hash)
    }

    function visit(node, insideCode = false) {
      if (!node) return
      const isCode = insideCode || node.tagName === 'code' || node.tagName === 'pre'

      if (node.type === 'text' && !isCode && node.value.trim()) {
        // "Use_Cases" becomes "Use Cases"
        const text = fixCase(node.value).replace(/([A-Za-z]{2})_(?=[A-Za-z]{2})/g, '$1 ')
        const pieces = text.split(/(\s+)/)
        node.type = 'element'
        node.tagName = 'span'
        node.properties = { className: ['handwriting-run'] }
        node.children = pieces.flatMap((piece) => {
          if (!piece || /^\s+$/.test(piece)) {
            return { type: 'text', value: piece }
          }
          const variation = hashString(`${piece}-${wordIndex++}`) % 7
          const span = (classes, value) => ({
            type: 'element',
            tagName: 'span',
            properties: { className: classes },
            // The cursive capital I is hard to read, so it gets a printed one
            children: value.split(/(I)/).filter(Boolean).map((part) =>
              part === 'I'
                ? {
                  type: 'element', tagName: 'span', properties: { className: ['cap-i'] },
                  children: [{ type: 'text', value: part }]
                }
                : { type: 'text', value: part }
            ),
          })
          const word = span(['ink-word', `ink-variation-${variation}`], piece)

          // Now and then, a false start that has been struck out
          if (/^[a-z]{5,}$/i.test(piece) && hashString(piece + wordIndex) % 37 === 0) {
            const slip = piece.slice(0, 2 + (wordIndex % 3))
            return [span(['cutting'], slip), { type: 'text', value: ' ' }, word]
          }
          return word
        })
        return
      }

      node.children?.forEach((child) => visit(child, isCode))
    }

    visit(tree)
  }
}

// Redraws the diagram as blue ball-pen work: wobbly lines, no fills or shadows
function penStyle(svg, id, code) {
  // Labels go above sideways arrows, and beside arrows that run up or down
  const vertical = /^\s*(flowchart|graph)\s+(TD|TB|BT)/m.test(code)
  const shift = vertical ? 'transform: translateX(60%);' : 'transform: translateY(-14px);'
  const s = `#${id}`
  const extra = `
    <filter id="${id}-pen" filterUnits="userSpaceOnUse" x="-5000" y="-5000" width="10000" height="10000">
      <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="2" seed="7" />
      <feDisplacementMap in="SourceGraphic" scale="6" xChannelSelector="R" yChannelSelector="G" />
    </filter>
    <style>
      ${s} * { filter: none !important; box-shadow: none !important; }
      ${s} :is(rect, circle, ellipse, polygon, path, line) {
        fill: none !important;
        stroke: #27408b !important;
        stroke-width: 1.4px !important;
        filter: url(#${id}-pen) !important;
      }
      ${s} marker path { fill: #27408b !important; filter: none !important; }
      ${s} :is(text, tspan) { fill: #27408b !important; stroke: none !important; }
      ${s} :is(text, tspan, span, div, p) {
        font-family: '${HAND_FONT}', cursive !important;
        color: #27408b !important;
      }
      ${s} foreignObject { overflow: visible; }
      ${s} :is(.edgeLabel, .edgeLabel *, .labelBkg) { background: transparent !important; }
      ${s} .edgeLabel rect { fill: none !important; stroke: none !important; }
      ${s} .edgeLabel foreignObject > div { position: relative !important; ${shift} }
      /* a thin halo keeps the words readable without blanking the ruled lines */
      ${s} .edgeLabel :is(span, p) { text-shadow: 0 0 2px #fff, 0 0 2px #fff; }
    </style>`
  return svg.replace(/<\/svg>\s*$/, `${extra}</svg>`)
}

function MermaidDiagram({ code }) {
  const [svg, setSvg] = useState('')
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function renderDiagram() {
      try {
        // Load the font first so boxes are sized to fit the handwriting
        await document.fonts.load(`17px '${HAND_FONT}'`)
        const id = `mermaid-${crypto.randomUUID().replaceAll('-', '')}`
        const result = await mermaid.render(id, code)
        if (!cancelled) {
          setSvg(penStyle(result.svg, id, code))
          setError(false)
        }
      } catch (err) {
        console.error(err)
        if (!cancelled) setError(true)
      }
    }

    renderDiagram()
    return () => {
      cancelled = true
    }
  }, [code])

  if (error) return <pre className="diagram-error">{code}</pre>
  if (!svg) return <p className="diagram-loading">Drawing diagram...</p>

  return <div className="mermaid-output" dangerouslySetInnerHTML={{ __html: svg }} />
}

function AnswerContent({ content }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeHandwriting]}
      components={{
        pre: ({ children }) => (
          <SnapToRules>
            <pre>{children}</pre>
          </SnapToRules>
        ),
        table: ({ children }) => (
          <SnapToRules>
            <div className="table-wrapper">
              <table>{children}</table>
            </div>
          </SnapToRules>
        ),
        code: ({ children, className }) => (
          <code className={className?.startsWith('language-') ? className : 'inline-code'}>
            {children}
          </code>
        ),
      }}
    >
      {content || ''}
    </ReactMarkdown>
  )
}

// Photographs the page, cuts it into A4 sheets and gives each a scanned look
async function scanToPdf(paper) {
  // Sharp, but within the browser's canvas height limit
  const ratio = Math.min(2.2, 30000 / paper.offsetHeight)
  const style = getComputedStyle(paper)
  const rule = parseFloat(style.lineHeight)
  const nudge = parseFloat(style.getPropertyValue('--nudge')) || 0
  const margin = parseFloat(style.getPropertyValue('--margin'))

  // Capture only the writing; the paper and lines are drawn below
  let shot
  paper.classList.add('scanning')
  try {
    shot = await toCanvas(paper, {
      pixelRatio: ratio,
      skipAutoScale: true, // stop long pages being shrunk
      filter: (node) => !node.classList?.contains('paper-top'),
    })
  } finally {
    paper.classList.remove('scanning')
  }

  const width = paper.offsetWidth
  const height = Math.round(width * 1.414)
  const head = rule * 3
  const room = Math.floor((height - head - rule) / rule) * rule

  // Where tables and diagrams start and end, so pages don't cut through them
  const paperTop = paper.getBoundingClientRect().top
  const removed = paper.querySelector('.paper-top').offsetHeight
  const blocks = [...paper.querySelectorAll('.snap')].map((el) => {
    const box = el.getBoundingClientRect()
    return [box.top - paperTop - removed, box.bottom - paperTop - removed]
  })
  const total = paper.offsetHeight - removed

  const pdf = new jsPDF({ unit: 'mm', format: 'a4' })
  let start = 0
  let page = 1
  const [pageField, dateField] = [...paper.querySelectorAll('.paper-top b')].map((el) => el.textContent.trim())
  const firstPage = parseInt(pageField, 10) || 1

  while (start < total - rule) {
    let end = Math.min(start + room, total)
    const cut = blocks.find(([top, bottom]) => top > start && top < end && bottom > end)
    // Break on a whole ruled line so every page lines up
    if (cut && cut[0] - start > rule * 3) end = Math.floor(cut[0] / rule) * rule

    const sheet = document.createElement('canvas')
    sheet.width = width * ratio
    sheet.height = height * ratio
    const ctx = sheet.getContext('2d')
    ctx.scale(ratio, ratio)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)

    // Slight tilt, as if placed by hand under the camera
    ctx.translate(width / 2, height / 2)
    ctx.rotate(((page % 2 ? 0.35 : -0.3) * Math.PI) / 180)
    ctx.translate(-width / 2, -height / 2)

    ctx.fillStyle = '#c4c6cc'
    for (let y = (((nudge - 1) % rule) + rule) % rule; y < height; y += rule) ctx.fillRect(0, y, width, 1)
    ctx.fillStyle = '#d65a5a'
    ctx.fillRect(margin, 0, 1, height)
    ctx.fillRect(margin + 5, 0, 1, height)

    ctx.drawImage(
      // use the capture's real scale, which may differ from the one requested
      shot, 0, start * (shot.width / width), shot.width, (end - start) * (shot.width / width),
      0, head, width, end - start
    )

    // Register header box
    const x = width - 190
    ctx.strokeStyle = '#555'
    ctx.fillStyle = '#fff'
    ctx.fillRect(x, 12, 170, 54)
    ctx.strokeRect(x, 12, 170, 54)
    ctx.strokeRect(x, 12, 170, 27)
    ctx.fillStyle = '#444'
    ctx.font = '12px sans-serif'
    ctx.fillText('Page No.', x + 8, 30)
    ctx.fillText('Date', x + 8, 57)
    ctx.fillStyle = '#27408b'
    ctx.font = `18px '${HAND_FONT}'`
    ctx.fillText(String(firstPage + page - 1), x + 75, 32)
    ctx.fillText(dateField || '', x + 60, 59)

    // Uneven light and paper grain
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const light = ctx.createLinearGradient(0, 0, sheet.width, sheet.height)
    light.addColorStop(0, 'rgba(0,0,0,0)')
    light.addColorStop(1, 'rgba(40,35,30,0.13)')
    ctx.fillStyle = light
    ctx.fillRect(0, 0, sheet.width, sheet.height)
    const image = ctx.getImageData(0, 0, sheet.width, sheet.height)
    for (let i = 0; i < image.data.length; i += 4) {
      const grain = (Math.random() - 0.5) * 7
      image.data[i] += grain - 3
      image.data[i + 1] += grain - 3
      image.data[i + 2] += grain - 4
    }
    ctx.putImageData(image, 0, 0)

    if (page > 1) pdf.addPage()
    pdf.addImage(sheet.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, 210, 297)
    start = end
    page++
  }

  pdf.save('assignment-scan.pdf')
}

function App() {
  const [file, setFile] = useState(null)
  const [subject, setSubject] = useState('General')
  const [academicLevel, setAcademicLevel] = useState('College')
  const [answerLength, setAnswerLength] = useState('Medium')
  const [student, setStudent] = useState({ name: '', batch: '', enrollment: '' })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [assignment, setAssignment] = useState(null)

  function handleFileChange(event) {
    const selected = event.target.files?.[0]
    setError('')
    setAssignment(null)

    if (!selected) {
      setFile(null)
      return
    }

    const extension = selected.name.substring(selected.name.lastIndexOf('.')).toLowerCase()
    let problem = ''
    if (!ALLOWED.includes(extension)) {
      problem = 'Please upload a PDF, DOCX, JPG, PNG or WEBP file.'
    } else if (selected.size > MAX_FILE_SIZE) {
      problem = 'File size cannot exceed 20 MB.'
    }

    if (problem) {
      setError(problem)
      setFile(null)
      event.target.value = ''
      return
    }

    setFile(selected)
  }

  async function generateAnswers(event) {
    event.preventDefault()

    if (!file) {
      setError('Please upload your assignment first.')
      return
    }

    setLoading(true)
    setError('')
    setAssignment(null)

    const formData = new FormData()
    formData.append('file', file)
    formData.append('subject', subject)
    formData.append('academic_level', academicLevel)
    formData.append('answer_length', answerLength)

    try {
      const response = await fetch(`${API_URL}/generate-answers`, {
        method: 'POST',
        body: formData,
      })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.detail || 'Unable to generate answers.')
      }
      if (!Array.isArray(data.questions)) {
        throw new Error('Unexpected response received from the server.')
      }

      setAssignment(data)
      setTimeout(() => {
        document.getElementById('results')?.scrollIntoView({ behavior: 'smooth' })
      }, 100)
    } catch (err) {
      console.error(err)
      setError(
        err.message ||
        'Could not connect to the backend. Check whether FastAPI is running.'
      )
    } finally {
      setLoading(false)
    }
  }

  // Put each ruled line just under the writing, using the font's real baseline
  useEffect(() => {
    if (!assignment) return
    document.fonts.load(`19px '${HAND_FONT}'`).then(() => {
      const paper = document.getElementById('printable-assignment')
      if (!paper) return
      const probe = document.createElement('div')
      const mark = document.createElement('span')
      mark.style.cssText = 'display:inline-block;width:1px;height:0'
      probe.append('Ag', mark)
      // Measure where the writing really is, not where it should be
      const host = paper.querySelector('.question-text') || paper
      host.prepend(probe)
      const rule = probe.getBoundingClientRect().height
      const baseline = mark.getBoundingClientRect().bottom - probe.getBoundingClientRect().top
      const y = probe.getBoundingClientRect().top - paper.getBoundingClientRect().top
      probe.remove()
      const offset = Math.round(y - paper.clientTop + baseline + 2)
      paper.style.setProperty('--nudge', `${(((offset % rule) + rule) % rule) - rule}px`)
    })
  }, [assignment])

  async function downloadPDF() {
    if (!assignment) return
    try {
      await document.fonts.ready
      await scanToPdf(document.getElementById('printable-assignment'))
    } catch (err) {
      console.error(err)
      window.alert('Could not create the PDF. Please try again.')
    }
  }

  function toggleEditing(event) {
    const paper = document.getElementById('printable-assignment')
    const editing = paper.contentEditable !== 'true'
    paper.contentEditable = String(editing)
    paper.spellcheck = false
    event.currentTarget.textContent = editing ? 'Done editing' : 'Edit page'
    if (editing) paper.focus()
  }

  function strikeSelection() {
    const paper = document.getElementById('printable-assignment')
    const selection = window.getSelection()
    if (!selection.rangeCount || selection.isCollapsed) return
    const range = selection.getRangeAt(0)
    if (!paper.contains(range.commonAncestorContainer)) return
    const struck = document.createElement('span')
    struck.className = 'cutting'
    struck.textContent = range.toString()
    range.deleteContents()
    range.insertNode(struck)
    selection.removeAllRanges()
  }

  function startNewAssignment() {
    setAssignment(null)
    setFile(null)
    setError('')
    const input = document.getElementById('assignment-file')
    if (input) input.value = ''
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <main className="app-container">
      <header className="site-header no-print">
        <a href="/" className="brand">
          <span className="brand-icon">A</span>
          <span>Answerly</span>
        </a>
        <span className="header-label">AI Assignment Assistant</span>
      </header>

      {!assignment && (
        <>
          <section className="hero-section no-print">
            <div className="hero-badge">
              <span className="status-dot"></span>
              Your personal AI study assistant
            </div>
            <h1>
              Turn your assignments into
              <span className="gradient-text"> complete answers.</span>
            </h1>
            <p className="hero-description">
              Upload your assignment, get clear answers and prepare your
              handwritten-style register pages.
            </p>
          </section>

          <section className="upload-section no-print">
            <form onSubmit={generateAnswers} className="upload-card">
              <div className="section-heading">
                <div>
                  <h2>Upload your assignment</h2>
                  <p>Select the assignment document you want to solve.</p>
                </div>
                <span className="step-number">01</span>
              </div>

              <label htmlFor="assignment-file" className="drop-zone">
                <span className="upload-icon">↑</span>
                <strong>{file ? 'File selected' : 'Choose a file to upload'}</strong>
                <span className="upload-subtext">
                  {file ? file.name : 'Click here to browse your files'}
                </span>
                <span className="file-formats">PDF · DOCX · JPG · PNG · WEBP</span>
                <input
                  id="assignment-file"
                  type="file"
                  accept={ALLOWED.join(',')}
                  onChange={handleFileChange}
                  hidden
                />
              </label>

              <div className="settings-heading">
                <div>
                  <h2>Customize your answers</h2>
                  <p>Choose the level of detail you need.</p>
                </div>
                <span className="step-number">02</span>
              </div>

              <div className="settings-grid">
                <div className="form-group">
                  <label htmlFor="subject">Subject</label>
                  <input
                    id="subject"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="e.g. Computer Science"
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="academic-level">Academic level</label>
                  <select
                    id="academic-level"
                    value={academicLevel}
                    onChange={(e) => setAcademicLevel(e.target.value)}
                  >
                    {['School', 'High School', 'Undergraduate', 'College', 'Postgraduate'].map(
                      (level) => (
                        <option key={level} value={level}>{level}</option>
                      )
                    )}
                  </select>
                </div>

                <div className="form-group full-width">
                  <label htmlFor="answer-length">Answer length</label>
                  <select
                    id="answer-length"
                    value={answerLength}
                    onChange={(e) => setAnswerLength(e.target.value)}
                  >
                    <option value="Short">Short — concise</option>
                    <option value="Medium">Medium — balanced</option>
                    <option value="Long">Long — detailed</option>
                  </select>
                </div>

                {STUDENT_FIELDS.map(([key, label]) => (
                  <div className="form-group" key={key}>
                    <label htmlFor={key}>{label}</label>
                    <input
                      id={key}
                      value={student[key]}
                      onChange={(e) => setStudent({ ...student, [key]: e.target.value })}
                    />
                  </div>
                ))}
              </div>

              {error && (
                <div className="error-message" role="alert">{error}</div>
              )}

              <button type="submit" className="generate-button" disabled={loading || !file}>
                {loading ? 'Generating answers...' : 'Generate answers →'}
              </button>
              <p className="privacy-note">
                No account required. Upload your assignment to get started.
              </p>
            </form>
          </section>
        </>
      )}

      {loading && (
        <div className="loading-message no-print">
          <div className="loading-animation"></div>
          <h3>Working on your assignment</h3>
          <p>Reading your questions and preparing your answers...</p>
        </div>
      )}

      {assignment && (
        <section id="results" className="results-section">
          <div className="results-toolbar no-print">
            <div>
              <span className="results-eyebrow">YOUR ASSIGNMENT</span>
              <h2>Your register pages are ready</h2>
              <p>{assignment.questions.length} question(s) identified</p>
            </div>
            <div className="toolbar-actions">
              <button type="button" className="secondary-button" onClick={toggleEditing}>
                Edit page
              </button>
              <button
                type="button"
                className="secondary-button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={strikeSelection}
              >
                Strike out
              </button>
              <button type="button" className="secondary-button" onClick={startNewAssignment}>
                New assignment
              </button>
              <button type="button" className="download-button" onClick={downloadPDF}>
                ↓ Download PDF
              </button>
            </div>
          </div>

          <article className="assignment-paper" id="printable-assignment">
            <header className="paper-header">
              <div className="paper-top">
                <div>
                  <span>Page No. <b>1</b></span>
                  <span>Date <b>{new Date().toLocaleDateString('en-GB')}</b></span>
                </div>
              </div>
              <h1>{printedI(assignment.assignment_title || 'Assignment')}</h1>
              {STUDENT_FIELDS.map(
                ([key, label]) =>
                  student[key] && (
                    <p className="paper-detail" key={key}>
                      {label} : {printedI(student[key])}
                    </p>
                  )
              )}
            </header>

            {assignment.questions.map((question, index) => (
              <section className="question-block" key={`${question.question_number}-${index}`}>
                <h2 className="question-title">
                  Q{question.question_number || index + 1})
                </h2>
                <div className="question-text">
                  <AnswerContent content={question.question_text} />
                </div>
                <div className="answer-label">Ans.</div>
                <div className="answer-content">
                  <AnswerContent content={question.answer_markdown} />
                </div>

                {question.diagrams?.length > 0 && (
                  <div className="diagrams-section">
                    {question.diagrams.map((diagram, i) => (
                      <div className="diagram-block" key={`${index}-${i}`}>
                        {diagram.description && <h3>{diagram.description}</h3>}
                        {diagram.mermaid_code && (
                          <SnapToRules>
                            <MermaidDiagram code={diagram.mermaid_code} />
                          </SnapToRules>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </article>

          <div className="bottom-download no-print">
            <p>Ready to save your register pages as a PDF?</p>
            <button type="button" className="download-button" onClick={downloadPDF}>
              ↓ Download PDF
            </button>
          </div>
        </section>
      )}

      <footer className="site-footer no-print">
        <span>Answerly</span>
        <span>Made to make studying easier.</span>
      </footer>
    </main>
  )
}

export default App