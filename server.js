require("dotenv").config();
const fs = require("fs");
const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());

process.on("unhandledRejection", (err) => console.log("Unhandled:", err));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let store = [];
let currentRepo = "";

const STORE_FILE = "store.json";
const MAX_FILES = 12;
const MAX_CHUNKS = 60;
const MAX_FILE_SIZE = 20000;
const SKIP_FOLDERS = ["node_modules", "test", "tests", "__tests__", "examples", "dist", "build", "vendor", "docs"];
const ALLOWED = [".js", ".jsx", ".ts", ".tsx", ".py", ".java", ".json", ".md", ".html", ".css"];
const CHAT_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];

const ghHeaders = process.env.GITHUB_TOKEN
  ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
  : {};

function chunkCode(code, filePath, size = 40) {
  const lines = code.split("\n");
  const chunks = [];
  for (let i = 0; i < lines.length; i += size) {
    chunks.push({
      file: filePath,
      startLine: i + 1,
      endLine: Math.min(i + size, lines.length),
      text: lines.slice(i, i + size).join("\n"),
    });
  }
  return chunks;
}

async function getEmbedding(text) {
  let lastError = "";
  for (let attempt = 1; attempt <= 4; attempt++) {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": process.env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          model: "models/gemini-embedding-001",
          content: { parts: [{ text }] },
        }),
      }
    );
    const data = await response.json();
    if (data.embedding) return data.embedding.values;

    lastError = JSON.stringify(data);
    const code = data.error && data.error.code;
    if (code === 429 || code === 503) {
      await sleep(3000 * attempt);
      continue;
    }
    break;
  }
  throw new Error(lastError);
}

function cosineSimilarity(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function findSimilar(question, topK = 3) {
  const questionEmbedding = await getEmbedding(question);
  return store
    .map((chunk) => ({
      file: chunk.file,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      text: chunk.text,
      score: cosineSimilarity(questionEmbedding, chunk.embedding),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

async function askGemini(question, chunks) {
  const context = chunks
    .map((c) => `File: ${c.file} (lines ${c.startLine}-${c.endLine})\n${c.text}`)
    .join("\n\n---\n\n");

  const prompt = `You are a helpful assistant that answers questions about a code repository.
Use ONLY the code snippets below to answer. Mention the file name and line numbers you used.
If the snippets do not contain the answer, say you could not find it.

CODE SNIPPETS:
${context}

QUESTION: ${question}`;

  let lastError = "";

  for (const model of CHAT_MODELS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": process.env.GEMINI_API_KEY,
            },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
            signal: AbortSignal.timeout(30000),
          }
        );
        const data = await response.json();

        if (data.candidates) {
          return data.candidates[0].content.parts.map((p) => p.text || "").join("");
        }

        lastError = JSON.stringify(data);
        if (data.error && data.error.code === 503) {
          await sleep(2000 * attempt);
          continue;
        }
        break;
      } catch (err) {
        lastError = err.message;
      }
    }
  }

  throw new Error(lastError);
}

function parseRepoUrl(url) {
  const match = url.match(/github\.com\/([^\/]+)\/([^\/#?]+)/);
  if (!match) return null;
  return { owner: match[1], repo: match[2].replace(/\.git$/, "") };
}

async function fetchCode(owner, repo, path) {
  const safePath = path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/contents/${safePath}`,
    { headers: ghHeaders }
  );
  const data = await response.json();
  if (!data.content) {
    throw new Error("Could not read " + path + ": " + (data.message || ""));
  }
  return Buffer.from(data.content, "base64").toString("utf-8");
}

app.get("/index-repo", async (req, res) => {
  try {
    const parsed = parseRepoUrl(req.query.url || "");
    if (!parsed) {
      return res.status(400).send("Please give a valid GitHub repo URL");
    }
    const { owner, repo } = parsed;
    console.log("Indexing", owner + "/" + repo);

    const treeRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/trees/HEAD?recursive=1`,
      { headers: ghHeaders }
    );
    const treeData = await treeRes.json();
    if (!treeData.tree) {
      return res
        .status(400)
        .send("Could not read repo: " + (treeData.message || "unknown error"));
    }

    const files = treeData.tree
      .filter((item) => item.type === "blob")
      .filter((item) => ALLOWED.some((ext) => item.path.endsWith(ext)))
      .filter((item) => !item.path.split("/").some((part) => SKIP_FOLDERS.includes(part)))
      .filter((item) => item.size && item.size <= MAX_FILE_SIZE)
      .slice(0, MAX_FILES)
      .map((item) => item.path);

    if (files.length === 0) {
      return res.status(400).send("No code files found in this repo");
    }

    const newStore = [];
    for (const path of files) {
      const code = await fetchCode(owner, repo, path);
      const chunks = chunkCode(code, path);
      for (const chunk of chunks) {
        if (newStore.length >= MAX_CHUNKS) break;
        chunk.embedding = await getEmbedding(chunk.text);
        newStore.push(chunk);
        console.log("Embedded", newStore.length, "chunks");
        await sleep(700);
      }
      if (newStore.length >= MAX_CHUNKS) break;
    }

    store = newStore;
    currentRepo = `${owner}/${repo}`;
    fs.writeFileSync(STORE_FILE, JSON.stringify({ repo: currentRepo, store }));

    res.json({
      message: "Indexing done",
      repo: currentRepo,
      totalChunks: store.length,
      files,
    });
  } catch (err) {
    console.log("Index error:", err.message);
    res.status(500).send(err.message);
  }
});

app.get("/status", (req, res) => {
  res.json({ repo: currentRepo, totalChunks: store.length });
});

app.get("/search", async (req, res) => {
  try {
    const question = req.query.q;
    if (!question) {
      return res.status(400).send("Add a question like /search?q=your question");
    }
    if (store.length === 0) {
      return res.status(400).send("Store is empty. Index a repo first.");
    }
    const results = await findSimilar(question);
    res.json(
      results.map((r) => ({
        file: r.file,
        lines: `${r.startLine}-${r.endLine}`,
        score: r.score.toFixed(3),
        preview: r.text.slice(0, 150),
      }))
    );
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/ask", async (req, res) => {
  try {
    const question = req.query.q;
    if (!question) {
      return res.status(400).send("Add a question like /ask?q=your question");
    }
    if (store.length === 0) {
      return res.status(400).send("Store is empty. Index a repo first.");
    }
    const chunks = await findSimilar(question);
    const answer = await askGemini(question, chunks);
    res.json({
      answer,
      sources: chunks.map((c) => ({
        file: c.file,
        lines: `${c.startLine}-${c.endLine}`,
        score: c.score.toFixed(3),
      })),
    });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

try {
  if (fs.existsSync(STORE_FILE)) {
    const saved = JSON.parse(fs.readFileSync(STORE_FILE, "utf-8"));
    store = saved.store;
    currentRepo = saved.repo;
    console.log(`Loaded ${store.length} chunks for ${currentRepo}`);
  }
} catch (err) {
  console.log("Could not load saved index");
}

const PORT = 5050;
app.listen(PORT, (err) => {
  if (err) {
    console.log("Listen error:", err.message);
    return;
  }
  console.log("Server running on " + PORT);
});