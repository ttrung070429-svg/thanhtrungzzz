'use strict';

const express = require('express');
const cookieSession = require('cookie-session');
const helmet = require('helmet');
const multer = require('multer');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const SITE_PASSWORD = process.env.SITE_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const VIDEO_DIR = path.join(DATA_DIR, 'videos');
const META_FILE = path.join(DATA_DIR, 'videos.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;

if (!SITE_PASSWORD || !SESSION_SECRET) {
  console.error('Missing required environment variables: SITE_PASSWORD and SESSION_SECRET.');
  process.exit(1);
}
if (SESSION_SECRET.length < 32) {
  console.error('SESSION_SECRET must be at least 32 characters long.');
  process.exit(1);
}

fs.mkdirSync(VIDEO_DIR, { recursive: true });
if (!fs.existsSync(META_FILE)) fs.writeFileSync(META_FILE, '[]\n', { flag: 'wx' });

if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

// The frontend currently uses inline CSS and JavaScript, so allow those while
// keeping other resource types restricted to this site.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'"],
      upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null
    }
  },
  crossOriginResourcePolicy: { policy: 'same-site' }
}));
app.use(express.json({ limit: '1mb' }));
app.use(cookieSession({
  name: 'ttplus.sid',
  keys: [SESSION_SECRET],
  maxAge: 7 * 24 * 60 * 60 * 1000,
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production'
}));

function readVideos() {
  try {
    const parsed = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Could not read video metadata:', error.message);
    throw new Error('Không đọc được danh sách video.');
  }
}

function writeVideos(videos) {
  const tempFile = `${META_FILE}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(videos, null, 2));
  fs.renameSync(tempFile, META_FILE);
}

function loggedIn(req, res, next) {
  if (req.session && req.session.ok === true) return next();
  return res.status(401).json({ error: 'Vui lòng mở khóa thư viện trước.' });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, VIDEO_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 12);
    cb(null, `${crypto.randomUUID()}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_VIDEO_BYTES, files: 1 }
});

app.get('/health', (_req, res) => res.json({ ok: true }));
app.get('/api/me', (req, res) => res.json({ ok: !!(req.session && req.session.ok) }));

app.post('/api/login', (req, res) => {
  const supplied = Buffer.from(String((req.body && req.body.password) || ''));
  const expected = Buffer.from(SITE_PASSWORD);
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return res.status(401).json({ error: 'Mật khẩu chưa đúng.' });
  }
  req.session = { ok: true };
  return res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  req.session = null;
  res.json({ ok: true });
});

app.get('/api/videos', loggedIn, (_req, res) => {
  try {
    res.json(readVideos().map(({ id, title, size, createdAt, mime }) => ({ id, title, size, createdAt, mime })));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/upload', loggedIn, (req, res) => {
  upload.single('video')(req, res, (err) => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? 'Video vượt quá giới hạn 2GB.'
        : err.code === 'LIMIT_UNEXPECTED_FILE'
          ? 'Chỉ được tải lên một video mỗi lần.'
          : err.message;
      return res.status(400).json({ error: message });
    }
    if (!req.file) return res.status(400).json({ error: 'Chưa chọn video.' });
    if (!req.file.mimetype || !req.file.mimetype.startsWith('video/')) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'Chỉ nhận tệp video.' });
    }
    try {
      const title = String((req.body && req.body.title) || req.file.originalname).slice(0, 120);
      const item = {
        id: path.basename(req.file.filename, path.extname(req.file.filename)),
        file: req.file.filename,
        title,
        size: req.file.size,
        mime: req.file.mimetype,
        createdAt: new Date().toISOString()
      };
      const videos = readVideos();
      videos.unshift(item);
      writeVideos(videos);
      return res.json({ ok: true, video: { id: item.id, title: item.title } });
    } catch (error) {
      fs.unlink(req.file.path, () => {});
      return res.status(500).json({ error: error.message || 'Không lưu được video.' });
    }
  });
});

app.get('/api/stream/:id', loggedIn, (req, res) => {
  let item;
  try {
    item = readVideos().find((video) => video.id === req.params.id);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
  if (!item || !item.file || path.basename(item.file) !== item.file) return res.sendStatus(404);
  const filePath = path.join(VIDEO_DIR, item.file);
  if (!fs.existsSync(filePath)) return res.sendStatus(404);
  const stat = fs.statSync(filePath);
  const range = req.headers.range;
  res.setHeader('Content-Type', item.mime || 'application/octet-stream');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store');
  if (!range) {
    res.setHeader('Content-Length', stat.size);
    return fs.createReadStream(filePath).pipe(res);
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match) return res.status(416).set('Content-Range', `bytes */${stat.size}`).end();
  let start;
  let end;
  if (match[1] === '') {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return res.status(416).set('Content-Range', `bytes */${stat.size}`).end();
    start = Math.max(0, stat.size - suffixLength);
    end = stat.size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? stat.size - 1 : Math.min(Number(match[2]), stat.size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= stat.size || end < start) {
    return res.status(416).set('Content-Range', `bytes */${stat.size}`).end();
  }
  res.status(206);
  res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
  res.setHeader('Content-Length', end - start + 1);
  return fs.createReadStream(filePath, { start, end }).pipe(res);
});

app.delete('/api/videos/:id', loggedIn, (req, res) => {
  try {
    const videos = readVideos();
    const item = videos.find((video) => video.id === req.params.id);
    if (!item) return res.sendStatus(404);
    if (item.file && path.basename(item.file) === item.file) {
      const filePath = path.join(VIDEO_DIR, item.file);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
    writeVideos(videos.filter((video) => video.id !== item.id));
    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Không xóa được video.' });
  }
});

app.use(express.static(PUBLIC_DIR, { index: 'index.html', extensions: ['html'] }));
app.get('*', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`THÀNH TRUNG+ running on port ${PORT}`);
  console.log(`Video data directory: ${DATA_DIR}`);
});
