const express = require('express');
const cors = require('cors');
const path = require('path');
const { dbRun, dbAll, dbGet } = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Built-in fallback quotes in case external APIs are offline or request limits are hit
const fallbackQuotes = [
  { text: "The only limit to our realization of tomorrow will be our doubts of today.", author: "Franklin D. Roosevelt", tags: "inspirational" },
  { text: "Life is what happens when you're busy making other plans.", author: "John Lennon", tags: "life" },
  { text: "Success is not final, failure is not fatal: it is the courage to continue that counts.", author: "Winston Churchill", tags: "courage, success" },
  { text: "Do not watch the clock; do what it does. Keep going.", author: "Sam Levenson", tags: "motivation" },
  { text: "The purpose of our lives is to be happy.", author: "Dalai Lama", tags: "happiness" },
  { text: "It always seems impossible until it's done.", author: "Nelson Mandela", tags: "determination" },
  { text: "The only way to do great work is to love what you do.", author: "Steve Jobs", tags: "career, work" },
  { text: "Believe you can and you're halfway there.", author: "Theodore Roosevelt", tags: "belief" },
  { text: "Be yourself; everyone else is already taken.", author: "Oscar Wilde", tags: "individuality" },
  { text: "In the middle of difficulty lies opportunity.", author: "Albert Einstein", tags: "opportunity" },
  { text: "You miss 100% of the shots you don't take.", author: "Wayne Gretzky", tags: "risk" },
  { text: "Spread love everywhere you go. Let no one ever come to you without leaving happier.", author: "Mother Teresa", tags: "love, kindness" },
  { text: "The way to get started is to quit talking and begin doing.", author: "Walt Disney", tags: "motivation" },
  { text: "If life were predictable it would cease to be life, and be without flavor.", author: "Eleanor Roosevelt", tags: "life" },
  { text: "If you look at what you have in life, you'll always have more.", author: "Oprah Winfrey", tags: "gratitude" }
];

// Helper to get a random item from fallbackQuotes
function getRandomFallbackQuote() {
  const index = Math.floor(Math.random() * fallbackQuotes.length);
  return fallbackQuotes[index];
}

// Route: Get a random quote from external API, save it to DB, and return it
app.get('/api/quote/random', async (req, res) => {
  let quoteText = '';
  let quoteAuthor = '';
  let quoteTags = '';

  try {
    // Attempt 1: Fetch from ZenQuotes API
    console.log('Fetching from ZenQuotes...');
    const response = await fetch('https://zenquotes.io/api/random');
    if (!response.ok) {
      throw new Error(`ZenQuotes responded with status: ${response.status}`);
    }
    const data = await response.json();
    if (data && data[0]) {
      quoteText = data[0].q;
      quoteAuthor = data[0].a || 'Unknown';
      quoteTags = 'zenquotes';
    } else {
      throw new Error('ZenQuotes returned invalid format');
    }
  } catch (zenError) {
    console.warn('ZenQuotes API failed:', zenError.message);
    
    // Attempt 2: Fetch from Quotable API (fallback)
    try {
      console.log('Fetching from Quotable (fallback)...');
      const response = await fetch('https://api.quotable.io/random');
      if (!response.ok) {
        throw new Error(`Quotable responded with status: ${response.status}`);
      }
      const data = await response.json();
      if (data && data.content) {
        quoteText = data.content;
        quoteAuthor = data.author || 'Unknown';
        quoteTags = data.tags ? data.tags.join(', ') : 'quotable';
      } else {
        throw new Error('Quotable returned invalid format');
      }
    } catch (quotableError) {
      console.warn('Quotable API failed:', quotableError.message);
      
      // Fallback: Pick from built-in quotes
      console.log('Using local offline fallback quotes...');
      const fallback = getRandomFallbackQuote();
      quoteText = fallback.text;
      quoteAuthor = fallback.author;
      quoteTags = fallback.tags;
    }
  }

  // Sanitize quote Text and Author
  quoteText = quoteText.trim();
  quoteAuthor = quoteAuthor.trim();

  try {
    // Save to database
    const insertResult = await dbRun(
      'INSERT INTO quotes (text, author, tags, source) VALUES (?, ?, ?, ?)',
      [quoteText, quoteAuthor, quoteTags, 'api']
    );

    // Retrieve the newly inserted quote to return full object with ID
    const newQuote = await dbGet('SELECT * FROM quotes WHERE id = ?', [insertResult.id]);
    res.json(newQuote);
  } catch (dbError) {
    console.error('Database write error:', dbError.message);
    // Return quote even if saving to DB failed (critical for reliability)
    res.json({
      id: null,
      text: quoteText,
      author: quoteAuthor,
      tags: quoteTags,
      source: 'api',
      is_favorite: 0,
      created_at: new Date().toISOString()
    });
  }
});

// Route: Get quote history (with optional search and favorites filters)
app.get('/api/history', async (req, res) => {
  const { search, favoritesOnly } = req.query;
  let sql = 'SELECT * FROM quotes WHERE 1=1';
  const params = [];

  if (favoritesOnly === 'true') {
    sql += ' AND is_favorite = 1';
  }

  if (search) {
    sql += ' AND (text LIKE ? OR author LIKE ?)';
    const searchParam = `%${search}%`;
    params.push(searchParam, searchParam);
  }

  sql += ' ORDER BY created_at DESC';

  try {
    const rows = await dbAll(sql, params);
    res.json(rows);
  } catch (error) {
    console.error('Error fetching history:', error.message);
    res.status(500).json({ error: 'Failed to retrieve history' });
  }
});

// Route: Add a custom quote
app.post('/api/history', async (req, res) => {
  const { text, author, tags } = req.body;

  if (!text || !text.trim()) {
    return res.status(400).json({ error: 'Quote text is required' });
  }

  const quoteText = text.trim();
  const quoteAuthor = (author && author.trim()) ? author.trim() : 'Anonymous';
  const quoteTags = tags ? tags.trim() : 'custom';

  try {
    const insertResult = await dbRun(
      'INSERT INTO quotes (text, author, tags, source) VALUES (?, ?, ?, ?)',
      [quoteText, quoteAuthor, quoteTags, 'custom']
    );
    const newQuote = await dbGet('SELECT * FROM quotes WHERE id = ?', [insertResult.id]);
    res.status(201).json(newQuote);
  } catch (error) {
    console.error('Error inserting custom quote:', error.message);
    res.status(500).json({ error: 'Failed to save custom quote' });
  }
});

// Route: Toggle favorite status of a quote
app.patch('/api/history/:id/favorite', async (req, res) => {
  const { id } = req.params;
  const { is_favorite } = req.body;

  // Expect is_favorite to be 0 or 1
  const favValue = is_favorite ? 1 : 0;

  try {
    // Check if quote exists
    const quote = await dbGet('SELECT * FROM quotes WHERE id = ?', [id]);
    if (!quote) {
      return res.status(404).json({ error: 'Quote not found' });
    }

    await dbRun('UPDATE quotes SET is_favorite = ? WHERE id = ?', [favValue, id]);
    const updatedQuote = await dbGet('SELECT * FROM quotes WHERE id = ?', [id]);
    res.json(updatedQuote);
  } catch (error) {
    console.error('Error updating favorite status:', error.message);
    res.status(500).json({ error: 'Failed to update favorite status' });
  }
});

// Route: Delete a quote from history
app.delete('/api/history/:id', async (req, res) => {
  const { id } = req.params;

  try {
    const quote = await dbGet('SELECT * FROM quotes WHERE id = ?', [id]);
    if (!quote) {
      return res.status(404).json({ error: 'Quote not found' });
    }

    await dbRun('DELETE FROM quotes WHERE id = ?', [id]);
    res.json({ message: 'Quote deleted successfully', id: parseInt(id) });
  } catch (error) {
    console.error('Error deleting quote:', error.message);
    res.status(500).json({ error: 'Failed to delete quote' });
  }
});

// Start the server
app.listen(PORT, () => {
  console.log(`Server is running at http://localhost:${PORT}`);
});
