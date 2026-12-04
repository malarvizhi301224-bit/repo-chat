import { useState, useEffect } from "react";
import "./App.css";

const API = "http://127.0.0.1:5050";

function App() {
  const [repoUrl, setRepoUrl] = useState("");
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [status, setStatus] = useState("No repo indexed yet");

  useEffect(() => {
    fetch(`${API}/status`)
      .then((res) => res.json())
      .then((data) => {
        if (data.totalChunks > 0) {
          setStatus(`Ready: ${data.repo} (${data.totalChunks} chunks)`);
        }
      })
      .catch(() => setStatus("Backend not running"));
  }, []);

  async function indexRepo() {
    const url = repoUrl.trim();
    if (!url || indexing) return;

    setIndexing(true);
    setStatus("Indexing... this can take a minute");
    try {
      const res = await fetch(`${API}/index-repo?url=${encodeURIComponent(url)}`);
      const raw = await res.text();
      let data = null;
      try {
        data = JSON.parse(raw);
      } catch (e) {
        data = null;
      }
      if (res.ok && data) {
        setStatus(`Ready: ${data.repo} (${data.totalChunks} chunks)`);
        setMessages([]);
      } else {
        setStatus("Indexing failed: " + raw);
      }
    } catch (err) {
      setStatus("Could not reach the server");
    }
    setIndexing(false);
  }

  async function sendQuestion() {
    const q = question.trim();
    if (!q || loading) return;

    setMessages((prev) => [...prev, { role: "user", text: q }]);
    setQuestion("");
    setLoading(true);

    try {
      const res = await fetch(`${API}/ask?q=${encodeURIComponent(q)}`);
      const raw = await res.text();
      let data = null;
      try {
        data = JSON.parse(raw);
      } catch (e) {
        data = null;
      }

      if (res.ok && data) {
        setMessages((prev) => [
          ...prev,
          { role: "ai", text: data.answer, sources: data.sources },
        ]);
      } else {
        setMessages((prev) => [...prev, { role: "ai", text: "Error: " + raw }]);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "ai", text: "Could not reach the server." },
      ]);
    }

    setLoading(false);
  }

  return (
    <div className="app">
      <h1>Repo Chat</h1>

      <div className="repo-row">
        <input
          value={repoUrl}
          onChange={(e) => setRepoUrl(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && indexRepo()}
          placeholder="https://github.com/owner/repo"
        />
        <button onClick={indexRepo} disabled={indexing}>
          {indexing ? "Indexing..." : "Index repo"}
        </button>
      </div>
      <div className="status">{status}</div>

      <div className="chat">
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            <div>{m.text}</div>
            {m.sources && (
              <div className="sources">
                Sources: {m.sources.map((s) => `${s.file} (${s.lines})`).join(", ")}
              </div>
            )}
          </div>
        ))}
        {loading && <div className="msg ai">Thinking...</div>}
      </div>

      <div className="input-row">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendQuestion()}
          placeholder="Ask about the repo..."
        />
        <button onClick={sendQuestion} disabled={loading || indexing}>
          Send
        </button>
      </div>
    </div>
  );
}

export default App;