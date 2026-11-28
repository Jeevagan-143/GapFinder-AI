
import { useEffect, useState } from 'react'

const API = 'http://127.0.0.1:8000'

function formatApiError(detail, status) {
  if (Array.isArray(detail)) {
    return detail.map(item => {
      if (item && typeof item === 'object') {
        const location = Array.isArray(item.loc) ? item.loc.join(' → ') : ''
        const message = item.msg || item.message || JSON.stringify(item)
        return `${location ? `${location}: ` : ''}${message}`
      }
      return String(item)
    }).join(' | ')
  }

  if (detail && typeof detail === 'object') {
    return detail.message || detail.msg || JSON.stringify(detail)
  }

  return detail ? String(detail) : `Request failed: ${status}`
}

async function request(path, options = {}, token = '') {
  const url = new URL(`${API}${path}`)
  if (token) url.searchParams.set('token', token)

  let response

  try {
    response = await fetch(url, options)
  } catch {
    throw new Error('Cannot connect to backend. Check that FastAPI is running at http://127.0.0.1:8000.')
  }

  const data = await response.json().catch(() => ({}))

  if (!response.ok) {
    throw new Error(formatApiError(data.detail ?? data, response.status))
  }

  return data
}

const navigation = [
  { id: 'dashboard', label: 'Dashboard', icon: '⌂' },
  { id: 'documents', label: 'Study Materials', icon: '▤' },
  { id: 'quiz', label: 'Diagnostic Quiz', icon: '✎' },
  { id: 'gaps', label: 'Knowledge Gaps', icon: '◉' },
  { id: 'revision', label: 'Revision Plan', icon: '▦' },
  { id: 'tutor', label: 'AI Tutor', icon: '✧' },
]

const OPTION_LABELS = ['A', 'B', 'C', 'D']

function getQuestions(data) {
  if (Array.isArray(data)) return data

  return (
    data?.questions ||
    data?.quiz?.questions ||
    data?.data?.questions ||
    []
  )
}

function getOptionEntries(options) {
  if (Array.isArray(options)) {
    return options.map((option, index) => [
      OPTION_LABELS[index] || String(index + 1),
      typeof option === 'object' ? option.text || option.label || String(option) : String(option),
    ])
  }

  if (options && typeof options === 'object') {
    return Object.entries(options)
  }

  return []
}

function App() {
  const [token, setToken] = useState(localStorage.getItem('gapfinder_token') || '')
  const [user, setUser] = useState(localStorage.getItem('gapfinder_name') || 'Student')
  const [active, setActive] = useState('dashboard')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dashboard, setDashboard] = useState(null)
  const [documents, setDocuments] = useState([])
  const [topics, setTopics] = useState([])
  const [gapReport, setGapReport] = useState(null)
  const [revisionPlan, setRevisionPlan] = useState(null)

  const [email, setEmail] = useState('student@demo.com')
  const [password, setPassword] = useState('demo123')

  const [file, setFile] = useState(null)
  const [docType, setDocType] = useState('study_material')
  const [quizTopic, setQuizTopic] = useState('')
  const [quiz, setQuiz] = useState(null)
  const [answers, setAnswers] = useState({})
  const [quizResult, setQuizResult] = useState(null)

  const [days, setDays] = useState(7)
  const [hours, setHours] = useState(2)
  const [question, setQuestion] = useState('')
  const [chat, setChat] = useState([])

  function showError(message) {
    setError(String(message))
    setNotice('')
  }

  function showNotice(message) {
    setNotice(message)
    setError('')
  }

  async function loadDashboard(authToken = token) {
    const [dash, docs, topicData] = await Promise.all([
      request('/api/dashboard', {}, authToken),
      request('/api/documents', {}, authToken),
      request('/api/topics', {}, authToken),
    ])

    setDashboard(dash)
    setDocuments(Array.isArray(docs) ? docs : docs.documents || [])

    const topicList = Array.isArray(topicData)
      ? topicData
      : topicData.topics || []

    setTopics(topicList)
  }

  async function login(event) {
    event.preventDefault()
    setLoading(true)
    showError('')

    try {
      const data = await request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })

      localStorage.setItem('gapfinder_token', data.access_token)
      localStorage.setItem('gapfinder_name', data.name || 'Student')

      setToken(data.access_token)
      setUser(data.name || 'Student')

      await loadDashboard(data.access_token)
      showNotice('Login successful! Welcome to GapFinder AI.')
    } catch (err) {
      showError(err.message)
    } finally {
      setLoading(false)
    }
  }

  function logout() {
    localStorage.removeItem('gapfinder_token')
    localStorage.removeItem('gapfinder_name')
    setToken('')
    setDashboard(null)
    setChat([])
    setActive('dashboard')
    setQuiz(null)
    setQuizResult(null)
    setAnswers({})
  }

  useEffect(() => {
    if (!token) return

    loadDashboard(token).catch(err => {
      showError(err.message)
      if (err.message.toLowerCase().includes('session')) logout()
    })

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function uploadDocument(event) {
    event.preventDefault()

    if (!file) {
      return showError('Please select a PDF or TXT file.')
    }

    setLoading(true)
    showError('')

    const form = new FormData()
    form.append('file', file)
    form.append('doc_type', docType)

    try {
      const data = await request('/api/documents/upload', {
        method: 'POST',
        body: form,
      }, token)

      showNotice(`Uploaded successfully. ${data.chunks_indexed ?? ''} chunks indexed.`)
      setFile(null)
      await loadDashboard()
    } catch (err) {
      showError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function generateQuiz(event) {
    event.preventDefault()

    if (!quizTopic.trim()) {
      return showError('Enter a topic first.')
    }

    setLoading(true)
    setQuiz(null)
    setQuizResult(null)
    setAnswers({})
    showError('')

    try {
      const data = await request(
        `/api/diagnostic/generate?topic=${encodeURIComponent(quizTopic)}`,
        {},
        token
      )

      if (!data.quiz_id) {
        throw new Error('Quiz ID was not returned by the backend. Please check quiz generation API.')
      }

      setQuiz(data)
      setAnswers({})
      showNotice('Diagnostic quiz generated successfully.')
    } catch (err) {
      showError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function submitQuiz(event) {
    event.preventDefault()

    const questions = getQuestions(quiz)

    if (!questions.length) {
      return showError('No quiz questions found. Generate a quiz first.')
    }

    if (!quiz?.quiz_id) {
      return showError('Quiz ID is missing. Please generate a new quiz.')
    }

    const submittedAnswers = questions.map((item, index) => {
      const questionId = String(item.question_id ?? index + 1)

      return {
        question_id: questionId,
        answer: String(answers[questionId] || '').trim().toUpperCase(),
      }
    })

    if (submittedAnswers.some(item => !item.answer)) {
      return showError('Please select an option for all questions.')
    }

    setLoading(true)
    showError('')

    try {
      const data = await request('/api/diagnostic/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quiz_id: quiz.quiz_id,
          answers: submittedAnswers,
        }),
      }, token)

      setQuizResult(data)
      showNotice('Your diagnostic quiz has been evaluated successfully!')
      await loadDashboard()
    } catch (err) {
      showError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function loadGaps() {
    setLoading(true)
    showError('')

    try {
      const data = await request('/api/gaps/report', {}, token)
      setGapReport(data)
    } catch (err) {
      showError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function generateRevision(event) {
    event.preventDefault()
    setLoading(true)
    showError('')

    try {
      const data = await request('/api/revision/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          days_remaining: Number(days),
          hours_per_day: Number(hours),
        }),
      }, token)

      setRevisionPlan(data)
      showNotice('Your revision plan has been generated.')
    } catch (err) {
      showError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function loadRevision() {
    setLoading(true)
    showError('')

    try {
      const data = await request('/api/revision/latest', {}, token)
      setRevisionPlan(data)
    } catch (err) {
      showError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function askTutor(event) {
    event.preventDefault()

    if (!question.trim()) return

    const currentQuestion = question
    setQuestion('')

    setChat(previous => [
      ...previous,
      { role: 'user', text: currentQuestion },
    ])

    setLoading(true)
    showError('')

    try {
      const data = await request('/api/tutor/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: currentQuestion }),
      }, token)

      setChat(previous => [
        ...previous,
        {
          role: 'assistant',
          text: data.answer,
          citations: data.citations || [],
        },
      ])
    } catch (err) {
      showError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (!token) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-5">
        <div className="w-full max-w-md rounded-3xl border border-white/10 bg-slate-900 p-8 shadow-2xl">
          <div className="mb-8 text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-600 text-3xl text-white">
              ✦
            </div>

            <h1 className="text-3xl font-bold text-white">GapFinder AI</h1>
            <p className="mt-2 text-sm text-slate-400">
              Your AI-powered diagnostic study assistant
            </p>
          </div>

          {error && <Alert type="error">{error}</Alert>}

          <form onSubmit={login} className="space-y-4">
            <div>
              <label className="mb-2 block text-sm text-slate-300">Email</label>
              <input
                className="field"
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
              />
            </div>

            <div>
              <label className="mb-2 block text-sm text-slate-300">Password</label>
              <input
                className="field"
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
              />
            </div>

            <button className="primary w-full" disabled={loading}>
              {loading ? 'Signing in...' : 'Sign in to Dashboard →'}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-slate-500">
            Demo login: student@demo.com / demo123
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 md:flex">
      <aside className="w-full border-b border-white/10 bg-slate-900 p-5 md:min-h-screen md:w-64 md:border-b-0 md:border-r">
        <div className="mb-7 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-600 text-2xl">
            ✦
          </div>

          <div>
            <h1 className="text-lg font-bold text-white">GapFinder AI</h1>
            <p className="text-xs text-slate-400">Study smarter</p>
          </div>
        </div>

        <nav className="grid grid-cols-2 gap-2 md:grid-cols-1">
          {navigation.map(item => (
            <button
              key={item.id}
              onClick={() => {
                setActive(item.id)
                setError('')
                setNotice('')

                if (item.id === 'gaps') loadGaps()
                if (item.id === 'revision') loadRevision()
              }}
              className={`flex items-center gap-3 rounded-xl px-4 py-3 text-left text-sm transition ${
                active === item.id
                  ? 'bg-violet-600 font-semibold text-white'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span className="text-lg">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>

        <div className="mt-7 rounded-2xl bg-slate-800 p-4">
          <p className="text-xs text-slate-400">Logged in as</p>
          <p className="mt-1 truncate font-semibold text-white">{user}</p>

          <button
            onClick={logout}
            className="mt-4 text-sm text-rose-300 hover:text-rose-200"
          >
            Sign out ↗
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 p-5 md:p-8">
        <header className="mb-7 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-violet-300">
              AI-powered learning workspace
            </p>

            <h2 className="mt-1 text-2xl font-bold text-white">
              {navigation.find(item => item.id === active)?.label}
            </h2>
          </div>

          <div className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-300">
            ● Backend connected
          </div>
        </header>

        {error && <Alert type="error">{error}</Alert>}
        {notice && <Alert type="success">{notice}</Alert>}

        {active === 'dashboard' && (
          <section className="space-y-6">
            <div className="rounded-3xl bg-gradient-to-r from-violet-700 via-indigo-700 to-blue-700 p-7 md:p-9">
              <p className="text-sm text-violet-100">
                Welcome back, {user} 👋
              </p>

              <h3 className="mt-3 max-w-xl text-3xl font-bold text-white md:text-4xl">
                Find your knowledge gaps. Build your confidence.
              </h3>

              <p className="mt-3 max-w-xl text-sm leading-6 text-indigo-100">
                Upload your study materials, take a diagnostic quiz and get a personalized revision plan.
              </p>

              <button
                onClick={() => setActive('documents')}
                className="mt-6 rounded-xl bg-white px-5 py-3 text-sm font-bold text-indigo-700 hover:bg-indigo-50"
              >
                Upload study material →
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard title="Documents" value={documents.length} icon="▤" />
              <StatCard title="Topics" value={topics.length} icon="◈" />
              <StatCard
                title="Quiz attempts"
                value={dashboard?.quiz_attempts ?? dashboard?.total_attempts ?? '—'}
                icon="✎"
              />
              <StatCard
                title="Average accuracy"
                value={dashboard?.average_accuracy != null ? `${dashboard.average_accuracy}%` : 'Track now'}
                icon="↗"
              />
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              <Panel title="Quick actions" subtitle="Continue your learning journey">
                <div className="grid gap-3 sm:grid-cols-2">
                  <QuickAction
                    title="Upload materials"
                    description="Add PDFs or text notes"
                    onClick={() => setActive('documents')}
                  />

                  <QuickAction
                    title="Start a quiz"
                    description="Test your understanding"
                    onClick={() => setActive('quiz')}
                  />

                  <QuickAction
                    title="View knowledge gaps"
                    description="Discover weak topics"
                    onClick={() => {
                      setActive('gaps')
                      loadGaps()
                    }}
                  />

                  <QuickAction
                    title="Ask AI Tutor"
                    description="Get answers with citations"
                    onClick={() => setActive('tutor')}
                  />
                </div>
              </Panel>

              <Panel title="Your study materials" subtitle="Recently available documents">
                {documents.length ? (
                  documents.slice(0, 5).map((doc, index) => (
                    <div
                      key={doc.id || index}
                      className="flex items-center justify-between border-b border-white/5 py-3 last:border-0"
                    >
                      <span className="truncate pr-3 text-sm text-slate-200">
                        ▤ {doc.filename}
                      </span>
                      <span className="text-xs text-slate-500">
                        {doc.doc_type}
                      </span>
                    </div>
                  ))
                ) : (
                  <Empty text="No documents uploaded yet. Upload your first study material." />
                )}
              </Panel>
            </div>
          </section>
        )}

        {active === 'documents' && (
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Upload study material" subtitle="Supported formats: PDF and TXT">
              <form onSubmit={uploadDocument} className="space-y-5">
                <label className="flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed border-slate-700 bg-slate-800/50 p-8 text-center hover:border-violet-500">
                  <span className="text-4xl">☁</span>

                  <span className="mt-3 font-semibold text-white">
                    {file ? file.name : 'Choose a study file'}
                  </span>

                  <span className="mt-1 text-xs text-slate-400">
                    Click to browse your computer
                  </span>

                  <input
                    type="file"
                    accept=".pdf,.txt"
                    className="hidden"
                    onChange={e => setFile(e.target.files?.[0] || null)}
                  />
                </label>

                <div>
                  <label className="mb-2 block text-sm text-slate-300">
                    Document type
                  </label>

                  <select
                    className="field"
                    value={docType}
                    onChange={e => setDocType(e.target.value)}
                  >
                    <option value="study_material">Study material / Notes</option>
                    <option value="past_paper">Past examination paper</option>
                  </select>
                </div>

                <button className="primary w-full" disabled={loading}>
                  {loading ? 'Uploading...' : 'Upload and process →'}
                </button>
              </form>
            </Panel>

            <Panel
              title="Uploaded documents"
              subtitle={`${documents.length} document(s) available`}
            >
              {documents.length ? (
                documents.map((doc, index) => (
                  <div key={doc.id || index} className="mb-3 rounded-xl bg-slate-800 p-4">
                    <p className="break-all font-medium text-white">
                      ▤ {doc.filename}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {doc.doc_type} · Document #{doc.id}
                    </p>
                  </div>
                ))
              ) : (
                <Empty text="Your uploaded files will appear here." />
              )}
            </Panel>
          </div>
        )}

        {active === 'quiz' && (
          <div className="space-y-5">
            <Panel
              title="Generate diagnostic quiz"
              subtitle="Choose a topic from your study materials"
            >
              <form onSubmit={generateQuiz} className="flex flex-col gap-3 sm:flex-row">
                <input
                  className="field flex-1"
                  placeholder="Example: Newton's laws of motion"
                  value={quizTopic}
                  onChange={e => setQuizTopic(e.target.value)}
                  required
                />

                <button className="primary" disabled={loading}>
                  {loading ? 'Generating...' : 'Generate quiz ✦'}
                </button>
              </form>

              {topics.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {topics.map((topic, index) => (
                    <button
                      key={topic.id || index}
                      onClick={() => setQuizTopic(typeof topic === 'string' ? topic : topic.name)}
                      className="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:border-violet-500"
                    >
                      {typeof topic === 'string' ? topic : topic.name}
                    </button>
                  ))}
                </div>
              )}
            </Panel>

            {quiz && (
              <Panel title="Your diagnostic quiz" subtitle={quiz.topic || quizTopic}>
                <form onSubmit={submitQuiz} className="space-y-5">
                  {getQuestions(quiz).map((item, index) => {
                    const questionId = String(item.question_id ?? index + 1)
                    const options = getOptionEntries(item.options)

                    return (
                      <div key={questionId} className="rounded-xl bg-slate-800 p-4">
                        <p className="font-semibold text-white">
                          {index + 1}. {item.question || item.question_text || item.text || 'Question'}
                        </p>

                        {options.length > 0 ? (
                          <div className="mt-3 space-y-2">
                            {options.map(([optionKey, optionText]) => (
                              <label
                                key={optionKey}
                                className={`flex cursor-pointer items-center gap-3 rounded-lg p-3 text-sm transition ${
                                  answers[questionId] === optionKey
                                    ? 'border border-violet-500 bg-violet-500/15 text-white'
                                    : 'bg-slate-900 text-slate-300 hover:bg-slate-700'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name={`question-${questionId}`}
                                  value={optionKey}
                                  checked={answers[questionId] === optionKey}
                                  onChange={() => setAnswers(prev => ({
                                    ...prev,
                                    [questionId]: optionKey,
                                  }))}
                                />

                                <span className="font-bold text-violet-300">
                                  {optionKey}.
                                </span>

                                <span>{optionText}</span>
                              </label>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-3 text-sm text-rose-300">
                            Options are missing for this question. Please generate the quiz again.
                          </p>
                        )}

                        {item.citation && (
                          <p className="mt-3 text-xs text-slate-500">
                            Source: {item.citation}
                          </p>
                        )}
                      </div>
                    )
                  })}

                  <button className="primary w-full" disabled={loading}>
                    {loading ? 'Evaluating...' : 'Submit answers →'}
                  </button>
                </form>
              </Panel>
            )}

            {quizResult && (
              <Panel title="Quiz evaluation" subtitle="Your latest result">
                <div className="mb-5 grid gap-3 sm:grid-cols-3">
                  <StatCard title="Score" value={`${quizResult.correct}/${quizResult.total}`} icon="✓" />
                  <StatCard title="Accuracy" value={`${quizResult.accuracy}%`} icon="◉" />
                  <StatCard title="Level" value={quizResult.level} icon="★" />
                </div>

                {quizResult.results?.map((result, index) => (
                  <div key={result.question_id || index} className="mb-3 rounded-xl bg-slate-800 p-4">
                    <p className="font-semibold text-white">
                      {index + 1}. {result.question}
                    </p>

                    <p className={`mt-2 text-sm ${result.is_correct ? 'text-emerald-300' : 'text-rose-300'}`}>
                      {result.is_correct ? '✓ Correct' : '✗ Incorrect'}
                    </p>

                    <p className="mt-1 text-sm text-slate-300">
                      Your answer: {result.your_answer}
                    </p>

                    <p className="text-sm text-slate-300">
                      Correct answer: {result.correct_answer}
                    </p>

                    {result.explanation && (
                      <p className="mt-2 text-sm leading-6 text-slate-400">
                        {result.explanation}
                      </p>
                    )}

                    {result.citation && (
                      <p className="mt-2 text-xs text-violet-300">
                        Source: {result.citation}
                      </p>
                    )}
                  </div>
                ))}
              </Panel>
            )}
          </div>
        )}

        {active === 'gaps' && (
          <Panel
            title="Knowledge gap analysis"
            subtitle="Understand your topic-wise performance"
          >
            <button
              onClick={loadGaps}
              className="secondary mb-5"
              disabled={loading}
            >
              {loading ? 'Loading...' : 'Refresh report ↻'}
            </button>

            {gapReport ? (
              <DataView data={gapReport} />
            ) : (
              <Empty text="Click refresh to load your knowledge gap report." />
            )}
          </Panel>
        )}

        {active === 'revision' && (
          <div className="space-y-5">
            <Panel
              title="Create your revision plan"
              subtitle="Set your exam timeline and daily study time"
            >
              <form
                onSubmit={generateRevision}
                className="grid gap-4 sm:grid-cols-3"
              >
                <div>
                  <label className="mb-2 block text-sm text-slate-300">
                    Days remaining
                  </label>

                  <input
                    className="field"
                    type="number"
                    min="1"
                    max="365"
                    value={days}
                    onChange={e => setDays(e.target.value)}
                  />
                </div>

                <div>
                  <label className="mb-2 block text-sm text-slate-300">
                    Hours per day
                  </label>

                  <input
                    className="field"
                    type="number"
                    min="0.5"
                    max="24"
                    step="0.5"
                    value={hours}
                    onChange={e => setHours(e.target.value)}
                  />
                </div>

                <div className="flex items-end">
                  <button className="primary w-full" disabled={loading}>
                    {loading ? 'Creating...' : 'Generate plan ✦'}
                  </button>
                </div>
              </form>

              <button
                onClick={loadRevision}
                className="mt-4 text-sm text-violet-300 hover:text-violet-200"
              >
                Load latest saved plan ↗
              </button>
            </Panel>

            {revisionPlan && (
              <Panel
                title="Your revision schedule"
                subtitle="Generated personalized study plan"
              >
                <DataView data={revisionPlan} />
              </Panel>
            )}
          </div>
        )}

        {active === 'tutor' && (
          <Panel
            title="GapFinder AI Tutor"
            subtitle="Ask questions from your uploaded study materials"
          >
            <div className="mb-5 min-h-72 space-y-4 rounded-2xl bg-slate-800/60 p-4">
              {!chat.length && (
                <Empty text="Hello! Ask me anything about your uploaded study materials." />
              )}

              {chat.map((message, index) => (
                <div
                  key={index}
                  className={`max-w-3xl rounded-2xl p-4 ${
                    message.role === 'user'
                      ? 'ml-auto bg-violet-700 text-white'
                      : 'bg-slate-800 text-slate-200'
                  }`}
                >
                  <p className="mb-2 text-xs font-bold uppercase tracking-wide opacity-60">
                    {message.role === 'user' ? 'You' : 'GapFinder AI'}
                  </p>

                  <p className="whitespace-pre-wrap text-sm leading-7">
                    {message.text}
                  </p>

                  {message.citations?.length > 0 && (
                    <div className="mt-3 border-t border-white/10 pt-3">
                      <p className="mb-1 text-xs font-semibold text-violet-300">
                        Sources
                      </p>

                      {message.citations.map((citation, i) => (
                        <p key={i} className="text-xs text-slate-400">
                          • {citation}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <form onSubmit={askTutor} className="flex flex-col gap-3 sm:flex-row">
              <input
                className="field flex-1"
                placeholder="Ask about Newton's laws..."
                value={question}
                onChange={e => setQuestion(e.target.value)}
              />

              <button className="primary" disabled={loading}>
                {loading ? 'Thinking...' : 'Ask AI →'}
              </button>
            </form>

            <p className="mt-3 text-xs text-slate-500">
              Answers are grounded in your uploaded study material and include source citations when available.
            </p>
          </Panel>
        )}
      </main>
    </div>
  )
}

function Alert({ type, children }) {
  return (
    <div
      className={`mb-5 rounded-xl border p-3 text-sm ${
        type === 'error'
          ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
      }`}
    >
      {children}
    </div>
  )
}

function Panel({ title, subtitle, children }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-slate-900 p-5 md:p-6">
      <h3 className="text-lg font-bold text-white">{title}</h3>

      {subtitle && (
        <p className="mt-1 mb-5 text-sm text-slate-400">{subtitle}</p>
      )}

      {children}
    </section>
  )
}

function StatCard({ title, value, icon }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-slate-900 p-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-400">{title}</p>
        <span className="text-xl text-violet-300">{icon}</span>
      </div>

      <p className="mt-3 text-3xl font-bold text-white">{value}</p>
    </div>
  )
}

function QuickAction({ title, description, onClick }) {
  return (
    <button
      onClick={onClick}
      className="rounded-xl border border-white/5 bg-slate-800 p-4 text-left transition hover:border-violet-500/50 hover:bg-slate-800/80"
    >
      <p className="font-semibold text-white">{title} →</p>
      <p className="mt-1 text-xs text-slate-400">{description}</p>
    </button>
  )
}

function Empty({ text }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-700 p-7 text-center text-sm text-slate-500">
      {text}
    </div>
  )
}

function DataView({ data }) {
  return (
    <pre className="max-h-[550px] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-slate-950 p-4 text-xs leading-6 text-slate-300">
      {JSON.stringify(data, null, 2)}
    </pre>
  )
}

export default App
