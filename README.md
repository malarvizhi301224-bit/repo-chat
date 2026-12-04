# Repo Chat: Chat with any GitHub repo (RAG)

Paste a public GitHub repo link, then ask questions about its code in plain English. The app finds the most relevant code pieces and uses Gemini to answer, with file names and line numbers as sources.

## How it works (RAG pipeline)

```
GitHub repo -> code files -> 40-line chunks -> embeddings -> saved index
Question -> embedding -> top 3 similar chunks -> Gemini -> answer + sources
```

1. **Fetch**: reads code files of a public repo using the GitHub API
2. **Chunk**: splits each file into 40-line pieces (with file name and line numbers)
3. **Embed**: converts each chunk into numbers using the Gemini embedding model
4. **Search**: finds the chunks closest in meaning to your question (cosine similarity)
5. **Answer**: sends the top 3 chunks and your question to Gemini, which answers using only that code

## Tech stack

- **Frontend**: React (Vite)
- **Backend**: Node.js, Express
- **AI**: Gemini API (embeddings and answers)
- **Data**: GitHub REST API, index saved in a local `store.json` file

## Run it locally

**1. Clone and install**
```
git clone <your-repo-url>
cd repo-chat
npm install
cd client
npm install
```

**2. Add your Gemini API key**

Create a `.env` file in the `repo-chat` folder:
```
GEMINI_API_KEY=your_key_here
```
Get a free key from Google AI Studio.

**3. Start the backend** (in the `repo-chat` folder)
```
node server.js
```
It runs on port 5050.

**4. Start the frontend** (in the `client` folder)
```
npm run dev
```
Open http://localhost:5173

## How to use

1. Paste a public GitHub repo URL and click **Index repo** (takes 1 to 2 minutes)
2. Wait for "Ready: owner/repo (xx chunks)"
3. Ask questions like "how is authentication handled?"

## Limitations

- Public repos only
- Indexes up to 12 code files and 60 chunks per repo (to stay within free API limits)
- Test, example and docs folders are skipped
- Free Gemini tier can be slow or busy at times; the app retries and falls back to other models

## Future improvements

- Show exact line numbers inside each chunk for more accurate citations
- Store embeddings in MongoDB Atlas Vector Search
- Index more files with batching
- Streaming answers and chat history