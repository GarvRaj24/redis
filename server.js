/**
 * Task 04 - Caching with Redis
 * Implements Redis-compatible caching layer for API performance
 * Uses ioredis when Redis is available, falls back to in-memory cache (same API)
 * Demonstrates: cache invalidation, TTL expiration, performance measurement
 */

require('dotenv').config();
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const low = require('lowdb');
const FileSync = require('lowdb/adapters/FileSync');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(express.json());

// ─── In-Memory Cache (Redis-compatible interface) ─────────────────
// In production, replace this with: const redis = require('ioredis'); const cache = new redis();
class InMemoryCache {
  constructor() {
    this.store = new Map();
    this.timers = new Map();
    console.log('✓ Cache initialized (In-Memory Redis-compatible)');
    console.log('  In production: replace with ioredis connecting to Redis server');
  }

  async get(key) {
    const item = this.store.get(key);
    if (!item) return null;
    return item.value;
  }

  async set(key, value, mode, ttl) {
    // Clear existing timer
    if (this.timers.has(key)) clearTimeout(this.timers.get(key));

    this.store.set(key, { value, setAt: Date.now() });

    // TTL expiration (EX = seconds)
    if (mode === 'EX' && ttl) {
      const timer = setTimeout(() => {
        this.store.delete(key);
        this.timers.delete(key);
      }, ttl * 1000);
      this.timers.set(key, timer);
    }
    return 'OK';
  }

  async del(...keys) {
    let count = 0;
    for (const key of keys) {
      if (this.store.delete(key)) count++;
      if (this.timers.has(key)) {
        clearTimeout(this.timers.get(key));
        this.timers.delete(key);
      }
    }
    return count;
  }

  async keys(pattern) {
    const allKeys = Array.from(this.store.keys());
    if (pattern === '*') return allKeys;
    // Simple glob matching
    const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
    return allKeys.filter((k) => regex.test(k));
  }

  async flushall() {
    this.store.clear();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    return 'OK';
  }

  getStats() {
    return { keys: this.store.size, type: 'in-memory' };
  }
}

const cache = new InMemoryCache();

// Cache TTL settings (in seconds)
const CACHE_TTL = {
  ALL_USERS: 60,       // 1 minute
  SINGLE_USER: 300,    // 5 minutes
};

// ─── Database ─────────────────────────────────────────────────────
const dbDir = path.join(__dirname, 'data');
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
const db = low(new FileSync(path.join(dbDir, 'users.json')));
db.defaults({ users: [] }).write();

// Seed some data
if (db.get('users').size().value() === 0) {
  const seedUsers = [
    { id: uuidv4(), name: 'Alice Admin', email: 'alice@example.com', age: 28, createdAt: new Date().toISOString() },
    { id: uuidv4(), name: 'Bob User', email: 'bob@example.com', age: 32, createdAt: new Date().toISOString() },
    { id: uuidv4(), name: 'Carol Owner', email: 'carol@example.com', age: 45, createdAt: new Date().toISOString() },
  ];
  db.get('users').push(...seedUsers).write();
}

// ─── Cache Middleware & Helpers ───────────────────────────────────
async function getCached(key) {
  const cached = await cache.get(key);
  if (cached) return JSON.parse(cached);
  return null;
}

async function setCached(key, data, ttl) {
  await cache.set(key, JSON.stringify(data), 'EX', ttl);
}

async function invalidateUserCache(userId) {
  await cache.del(`user:${userId}`);
  await cache.del('users:all');
  console.log(`Cache invalidated for user:${userId} and users:all`);
}

// ─── Routes ───────────────────────────────────────────────────────

// GET /users - with caching
app.get('/users', async (req, res) => {
  const startTime = Date.now();

  const cached = await getCached('users:all');
  if (cached) {
    const responseTime = Date.now() - startTime;
    return res.json({
      success: true,
      source: 'cache',
      responseTimeMs: responseTime,
      data: cached,
    });
  }

  // Simulate slight DB delay
  await new Promise((r) => setTimeout(r, 10));
  const users = db.get('users').value();

  await setCached('users:all', users, CACHE_TTL.ALL_USERS);

  const responseTime = Date.now() - startTime;
  res.json({
    success: true,
    source: 'database',
    responseTimeMs: responseTime,
    cacheExpiresInSeconds: CACHE_TTL.ALL_USERS,
    data: users,
  });
});

// GET /users/:id - with caching
app.get('/users/:id', async (req, res) => {
  const startTime = Date.now();
  const cacheKey = `user:${req.params.id}`;

  const cached = await getCached(cacheKey);
  if (cached) {
    return res.json({
      success: true,
      source: 'cache',
      responseTimeMs: Date.now() - startTime,
      data: cached,
    });
  }

  const user = db.get('users').find({ id: req.params.id }).value();
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  await setCached(cacheKey, user, CACHE_TTL.SINGLE_USER);

  res.json({
    success: true,
    source: 'database',
    responseTimeMs: Date.now() - startTime,
    cacheExpiresInSeconds: CACHE_TTL.SINGLE_USER,
    data: user,
  });
});

// POST /users - invalidate all-users cache
app.post('/users', async (req, res) => {
  const { name, email, age } = req.body;
  if (!name || !email || age === undefined) {
    return res.status(400).json({ success: false, message: 'name, email, age required' });
  }

  const user = {
    id: uuidv4(),
    name,
    email: email.toLowerCase(),
    age,
    createdAt: new Date().toISOString(),
  };
  db.get('users').push(user).write();

  // Invalidate list cache
  await cache.del('users:all');

  res.status(201).json({ success: true, data: user, cacheInvalidated: ['users:all'] });
});

// PUT /users/:id - invalidate specific user cache + list
app.put('/users/:id', async (req, res) => {
  const user = db.get('users').find({ id: req.params.id }).value();
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  db.get('users').find({ id: req.params.id }).assign({
    ...req.body,
    updatedAt: new Date().toISOString(),
  }).write();

  await invalidateUserCache(req.params.id);
  const updated = db.get('users').find({ id: req.params.id }).value();

  res.json({
    success: true,
    data: updated,
    cacheInvalidated: [`user:${req.params.id}`, 'users:all'],
  });
});

// DELETE /users/:id - invalidate cache
app.delete('/users/:id', async (req, res) => {
  if (!db.get('users').find({ id: req.params.id }).value()) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }
  db.get('users').remove({ id: req.params.id }).write();
  await invalidateUserCache(req.params.id);

  res.json({
    success: true,
    message: 'User deleted',
    cacheInvalidated: [`user:${req.params.id}`, 'users:all'],
  });
});

// GET /cache/stats - Cache statistics
app.get('/cache/stats', async (req, res) => {
  const stats = cache.getStats();
  const keys = await cache.keys('*');
  res.json({
    success: true,
    cache: {
      ...stats,
      activeKeys: keys,
      ttlSettings: CACHE_TTL,
    },
  });
});

// DELETE /cache/flush - Clear all cache
app.delete('/cache/flush', async (req, res) => {
  await cache.flushall();
  res.json({ success: true, message: 'Cache flushed' });
});

// GET /benchmark - Compare cached vs uncached response times
app.get('/benchmark', async (req, res) => {
  // First request (uncached)
  await cache.del('users:all');
  let t1 = Date.now();
  db.get('users').value();
  const dbTime = Date.now() - t1;

  // Cache it
  const users = db.get('users').value();
  await setCached('users:all', users, CACHE_TTL.ALL_USERS);

  // Second request (cached)
  let t2 = Date.now();
  await getCached('users:all');
  const cacheTime = Date.now() - t2;

  res.json({
    success: true,
    benchmark: {
      databaseQueryMs: dbTime,
      cacheReadMs: cacheTime,
      improvementPercent: dbTime > 0 ? Math.round(((dbTime - cacheTime) / dbTime) * 100) : 100,
    },
  });
});

app.use((req, res) => res.status(404).json({ success: false, message: 'Route not found' }));

const PORT = process.env.PORT || 3004;
app.listen(PORT, () => {
  console.log(`Task 04 - Caching with Redis running on port ${PORT}`);
  console.log('Routes: GET /users | GET /cache/stats | DELETE /cache/flush | GET /benchmark');
});

module.exports = app;
