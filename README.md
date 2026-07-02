# Task 04 — Caching with Redis

Implements a **Redis-compatible caching layer** to optimize API performance with cache invalidation, TTL expiration, and performance benchmarking.

## Features
- Redis-compatible in-memory cache (drop-in replaceable with `ioredis`)
- Cache frequently accessed endpoints (`GET /users`, `GET /users/:id`)
- Cache invalidation on data changes (PUT, DELETE)
- TTL expiration (60s for lists, 300s for single records)
- Response metadata: `source: cache | database`
- `/benchmark` endpoint to compare DB vs cache response times
- `/cache/stats` to view active cache keys
- `/cache/flush` to clear all cache

## Project Structure

```
task04-caching-redis/
├── server.js          # Main application with cache layer
├── data/
│   └── users.json     # Auto-created (gitignored)
├── package.json
├── .env
├── .env.example
├── .gitignore
└── README.md
```

## Setup

```bash
npm install
cp .env.example .env
npm start
# Server runs on http://localhost:3004
```

## Cache TTL Settings

| Cache Key | TTL | Description |
|-----------|-----|-------------|
| `users:all` | 60 seconds | All users list |
| `user:<id>` | 300 seconds | Single user |

## API Endpoints

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/users` | All users (cached) |
| GET | `/users/:id` | Single user (cached) |
| POST | `/users` | Create user + invalidate list cache |
| PUT | `/users/:id` | Update user + invalidate caches |
| DELETE | `/users/:id` | Delete user + invalidate caches |
| GET | `/cache/stats` | Active keys & cache info |
| DELETE | `/cache/flush` | Clear all cache |
| GET | `/benchmark` | DB vs cache speed comparison |

## Example Requests

### First request (from database)
```bash
curl http://localhost:3004/users
# Response includes: "source": "database", "responseTimeMs": 12
```

### Second request (from cache)
```bash
curl http://localhost:3004/users
# Response includes: "source": "cache", "responseTimeMs": 1
```

### View cache stats
```bash
curl http://localhost:3004/cache/stats
```
```json
{
  "cache": {
    "keys": 2,
    "type": "in-memory",
    "activeKeys": ["users:all", "user:abc123"],
    "ttlSettings": { "ALL_USERS": 60, "SINGLE_USER": 300 }
  }
}
```

### Benchmark
```bash
curl http://localhost:3004/benchmark
```
```json
{
  "benchmark": {
    "databaseQueryMs": 10,
    "cacheReadMs": 1,
    "improvementPercent": 90
  }
}
```

## Switch to Real Redis (Production)

```bash
npm install ioredis
```

Replace `InMemoryCache` class in `server.js` with:
```js
const Redis = require('ioredis');
const cache = new Redis({
  host: process.env.REDIS_HOST,
  port: process.env.REDIS_PORT,
  password: process.env.REDIS_PASSWORD || undefined,
});
```
The rest of the code stays identical — same `.get()`, `.set()`, `.del()`, `.keys()` interface.

## Tech Stack
- Node.js + Express.js
- Redis-compatible in-memory cache
- LowDB (database layer)
- dotenv


