import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;

app.use(express.json({ limit: '50mb' }));

// Webhook URLs
const WEBHOOK_URLS = {
  extract: 'https://hook.us2.make.com/4xs1g1r5kqum93flmhzylnrlo4y4ip8c',
  pipeline: 'https://hook.us2.make.com/5syr7y3lvbq9521djzwttsyqd7yv7u3b',
};

// Proxy endpoint
app.post('/api/proxy', async (req, res) => {
  const { target } = req.query;
  const url = WEBHOOK_URLS[target];

  if (!url) {
    return res.status(400).json({ error: 'Invalid target. Use ?target=extract or ?target=pipeline' });
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
    });

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await response.json();
      return res.status(response.status).json(data);
    } else {
      const text = await response.text();
      return res.status(response.status).send(text);
    }
  } catch (err) {
    console.error('Proxy error:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

// Serve static React build
app.use(express.static(join(__dirname, 'dist')));
app.get('*', (req, res) => {
  res.sendFile(join(__dirname, 'dist', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
