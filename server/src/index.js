import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import http from 'node:http';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Server as SocketServer } from 'socket.io';
import { WebSocketServer } from 'ws';
import {
  ensureMatch, saveMatch, nextSeq, saveBall, updateBallCommentary, getBalls, createUser, findUserByEmail,
  findUserById, publicUser, createPrediction, getPredictions, scoreOver,
  getLeaderboard, getChats, addChat
} from './store.js';
import { gemini, moderate } from './ai.js';

const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json());

const server = http.createServer(app);
const io = new SocketServer(server, { cors: { origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' } });
const nativeWs = new WebSocketServer({ noServer: true, path: '/ws' });
server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/ws') nativeWs.handleUpgrade(request, socket, head, (ws) => nativeWs.emit('connection', ws, request));
  else socket.destroy();
});

const JWT_SECRET = process.env.JWT_SECRET || 'krikbuzz-local-development-secret';
const chatWindows = new Map();
const simulatorTimers = new Map();

async function connectDatabase() {
  if (!process.env.MONGODB_URI) return false;
  try { await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 3000 }); return true; }
  catch (error) { console.warn(`MongoDB unavailable (${error.message}); using memory fallback.`); return false; }
}

function tokenFor(user) {
  return jwt.sign({ id: String(user._id), role: user.role }, JWT_SECRET, { expiresIn: '7d' });
}

function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required' });
  try { req.user = jwt.verify(header.slice(7), JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Invalid or expired token' }); }
}

async function resolveAuthUser(req) {
  if (!req.user?.id) return null;
  return findUserById(req.user.id);
}

function scoreboard(match) {
  const overs = `${Math.floor(match.legalBalls / 6)}.${match.legalBalls % 6}`;
  const currentRate = match.legalBalls ? (match.score / (match.legalBalls / 6)).toFixed(2) : '0.00';
  const targetRunRate = match.target > match.score ? ((match.target - match.score) / Math.max(1, 20 - match.legalBalls / 6)).toFixed(2) : null;
  return { score: match.score, wickets: match.wickets, overs, legalBalls: match.legalBalls, currentRunRate: currentRate, requiredRunRate: targetRunRate, target: match.target, teams: match.teams, striker: match.striker, nonStriker: match.nonStriker, bowler: match.bowler, status: match.status };
}

function fallbackCommentary(ball, match) {
  if (ball.wicket) return `WICKET! ${match.bowler} strikes, and the batsman is dismissed.`;
  if (ball.extras === 'wide') return 'Wide! The batter adds an extra without needing to strike.';
  if (ball.extras === 'noball') return 'No ball! The over continues with a free hit.';
  if (ball.runs === 6) return 'SIX! That is launched high and over the boundary.';
  if (ball.runs === 4) return 'FOUR! Crisp timing sends it racing to the rope.';
  if (ball.runs === 0) return 'Dot ball. Good pressure from the bowler.';
  return `${ball.runs} run${ball.runs === 1 ? '' : 's'} added to the total.`;
}

async function generateOneDelivery(matchId) {
  const match = await ensureMatch(matchId);
  const seq = await nextSeq(matchId);
  const roll = Math.random();
  let runs = 0;
  let extras = 'none';
  let wicket = false;
  if (roll < 0.08) wicket = true;
  else if (roll < 0.12) extras = 'wide', runs = 1;
  else if (roll < 0.16) extras = 'noball', runs = 1;
  else if (roll < 0.45) runs = 1;
  else if (roll < 0.58) runs = 2;
  else if (roll < 0.64) runs = 3;
  else if (roll < 0.82) runs = 4;
  else if (roll < 0.9) runs = 6;

  const isLegal = extras === 'none';
  const completedOverBefore = Math.floor(match.legalBalls / 6);
  match.score += runs;
  match.wickets = Math.min(10, match.wickets + (wicket ? 1 : 0));
  if (extras !== 'none') match.extras = (match.extras || 0) + runs;
  if (isLegal) match.legalBalls += 1;
  const completedOverAfter = Math.floor(match.legalBalls / 6);
  match.lastUpdated = new Date();

  const ball = {
    matchId, innings: match.innings, seq,
    over: Math.floor(match.legalBalls / 6) + (match.legalBalls % 6 ? 1 : 0),
    ball: match.legalBalls % 6 || 6,
    runs, extras, wicket, striker: match.striker, bowler: match.bowler,
    timestamp: new Date()
  };
  if (ball.over === 1 && match.legalBalls <= 6) ball.over = 1;
  ball.scoreboard = scoreboard(match);

  const saved = await saveBall(ball);
  if (!saved) return null;
  await saveMatch(match);

  const commentary = await gemini(
    `Write one short cricket commentary line using only this actual delivery: runs=${runs}, extras=${extras}, wicket=${wicket}, over=${ball.over}, ball=${ball.ball}. Do not invent players or events.`,
    fallbackCommentary(ball, match)
  );
  if (commentary) {
    ball.commentary = commentary;
    await updateBallCommentary(matchId, seq, commentary);
  }

  const event = { type: 'ball', matchId, seq, innings: ball.innings, over: ball.over, ball: ball.ball, runs, extras, wicket, scoreboard: ball.scoreboard, commentary: ball.commentary || '', timestamp: ball.timestamp };
  io.to(`match:${matchId}`).emit('ball', event);
  nativeWs.clients.forEach((client) => {
    if (client.readyState === 1 && client.matchId === matchId) client.send(JSON.stringify(event));
  });

  if (completedOverAfter > completedOverBefore) {
    await scoreOver(matchId, match.innings, completedOverAfter);
  }
  if (match.score >= match.target) match.status = 'CHASE COMPLETE';
  if (match.wickets >= 10) match.status = 'INNINGS COMPLETE';
  await saveMatch(match);
  return event;
}

async function replayMatch(socket, matchId, since) {
  const balls = await getBalls(matchId, since);
  for (const ball of balls) {
    socket.emit('ball', { type: 'ball', matchId, seq: ball.seq, innings: ball.innings, over: ball.over, ball: ball.ball, runs: ball.runs, extras: ball.extras, wicket: ball.wicket, scoreboard: ball.scoreboard, commentary: ball.commentary || '', timestamp: ball.timestamp });
  }
}

function startSimulator(matchId) {
  if (simulatorTimers.has(matchId)) return;
  const timer = setInterval(() => generateOneDelivery(matchId).catch((error) => console.error('Simulator error:', error)), 3000);
  simulatorTimers.set(matchId, timer);
}

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

app.post('/api/auth/signup', async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !email || !password || password.length < 6) return res.status(400).json({ error: 'Name, valid email and 6-character password are required' });
  if (await findUserByEmail(email)) return res.status(409).json({ error: 'Email already registered' });
  const normalizedEmail = email.trim().toLowerCase();
  const role = normalizedEmail === process.env.ADMIN_EMAIL?.toLowerCase() ? 'admin' : 'fan';
  const user = await createUser({ name: name.trim(), email: normalizedEmail, passwordHash: await bcrypt.hash(password, 10), role });
  res.status(201).json({ token: tokenFor(user), user: publicUser(user) });
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  const user = await findUserByEmail(email || '');
  if (!user || !(await bcrypt.compare(password || '', user.passwordHash))) return res.status(401).json({ error: 'Invalid credentials' });
  res.json({ token: tokenFor(user), user: publicUser(user) });
});

app.get('/api/matches', async (_req, res) => {
  const match = await ensureMatch('demo');
  res.json({ matches: [{ matchId: match.matchId, ...scoreboard(match), venue: match.venue }] });
});

app.get('/api/matches/:id/balls', async (req, res) => {
  res.json({ balls: await getBalls(req.params.id, req.query.since || 0) });
});

app.post('/api/matches/:id/predictions', auth, async (req, res) => {
  const match = await ensureMatch(req.params.id);
  const { innings, over, bucket } = req.body || {};
  if (![1, 2].includes(Number(innings)) || !['0-5', '6-10', '11+'].includes(bucket)) return res.status(400).json({ error: 'Invalid prediction' });
  const currentOver = Math.floor(match.legalBalls / 6) + 1;
  if (Number(innings) !== match.innings || Number(over) !== currentOver) return res.status(422).json({ error: 'Prediction is locked or belongs to a past/future over' });
  const prediction = await createPrediction({ userId: req.user.id, matchId: req.params.id, innings: Number(innings), over: Number(over), bucket });
  if (!prediction) return res.status(409).json({ error: 'Prediction already submitted for this over' });
  res.status(201).json({ prediction });
});

app.get('/api/matches/:id/predictions/history', auth, async (req, res) => {
  res.json({ predictions: await getPredictions(req.params.id, req.user.id) });
});

app.get('/api/matches/:id/leaderboard', async (req, res) => {
  res.json({ leaderboard: await getLeaderboard(req.params.id) });
});

app.post('/api/matches/:id/chat', auth, async (req, res) => {
  const user = await resolveAuthUser(req);
  if (!user) return res.status(401).json({ error: 'User not found' });
  const text = String(req.body?.text || '').trim();
  if (!text || text.length > 500) return res.status(400).json({ error: 'Chat message must be 1-500 characters' });
  const now = Date.now();
  const timestamps = (chatWindows.get(req.user.id) || []).filter((time) => now - time < 10000);
  if (timestamps.length >= 5) return res.status(429).json({ error: 'Slow down: 5 messages per 10 seconds allowed' });
  timestamps.push(now); chatWindows.set(req.user.id, timestamps);
  const decision = (await moderate(text)).toUpperCase();
  if (!decision.includes('ALLOW')) return res.status(422).json({ error: 'Message blocked by moderation' });
  const chat = await addChat({ userId: user._id, name: user.name, matchId: req.params.id, text });
  const event = { id: String(chat._id), name: chat.name, text: chat.text, timestamp: chat.timestamp };
  io.to(`match:${req.params.id}`).emit('chat', event);
  res.status(201).json({ message: event });
});

app.get('/api/matches/:id/chat', async (req, res) => {
  const chats = await getChats(req.params.id);
  res.json({ messages: chats.map((chat) => ({ id: String(chat._id), name: chat.name, text: chat.text, timestamp: chat.timestamp })) });
});

app.post('/api/matches/:id/ask', async (req, res) => {
  const question = String(req.body?.question || '').trim();
  if (!question) return res.status(400).json({ error: 'Question is required' });
  const match = await ensureMatch(req.params.id);
  const balls = await getBalls(req.params.id, 0);
  const latest = balls.slice(-6);
  const topScorer = balls.length ? match.striker : 'unavailable';
  const context = JSON.stringify({ team: match.teams.batting, score: match.score, wickets: match.wickets, overs: `${Math.floor(match.legalBalls / 6)}.${match.legalBalls % 6}`, runRate: (match.score / Math.max(match.legalBalls / 6, 0.1)).toFixed(2), striker: match.striker, nonStriker: match.nonStriker, bowler: match.bowler, target: match.target, status: match.status, topScorerAvailable: topScorer, lastOver: latest.map((ball) => ({ runs: ball.runs, extras: ball.extras, wicket: ball.wicket })) });
  const fallback = `${match.teams.batting} are ${match.score}/${match.wickets} after ${Math.floor(match.legalBalls / 6)}.${match.legalBalls % 6} overs. ${match.striker} is batting with ${match.nonStriker}; ${match.bowler} has the ball.`;
  const answer = await gemini(`Answer the cricket question using only this stored match JSON. Never invent statistics or events. If a fact is unavailable, say unavailable. Question: ${question}\nData: ${context}`, fallback);
  res.json({ answer });
});

app.post('/api/matches/:id/simulate', auth, async (req, res) => {
  const user = await resolveAuthUser(req);
  if (user?.role !== 'admin') return res.status(403).json({ error: 'Admin role required' });
  const event = await generateOneDelivery(req.params.id);
  res.json({ event: event || { error: 'No delivery generated' } });
});

io.on('connection', (socket) => {
  const matchId = socket.handshake.query.matchId || 'demo';
  socket.join(`match:${matchId}`);
  replayMatch(socket, matchId, Number(socket.handshake.query.since || 0)).catch(console.error);
  socket.on('sync', ({ since = 0, matchId: requestedId = 'demo' } = {}) => replayMatch(socket, requestedId, Number(since)).catch(console.error));
});

nativeWs.on('connection', (socket, request) => {
  const url = new URL(request.url, 'http://localhost');
  socket.matchId = url.searchParams.get('matchId') || 'demo';
  replayNative(socket, socket.matchId, Number(url.searchParams.get('since') || 0));
});

async function replayNative(socket, matchId, since) {
  const balls = await getBalls(matchId, since);
  balls.forEach((ball) => socket.send(JSON.stringify({ type: 'ball', matchId, seq: ball.seq, innings: ball.innings, over: ball.over, ball: ball.ball, runs: ball.runs, extras: ball.extras, wicket: ball.wicket, scoreboard: ball.scoreboard, commentary: ball.commentary || '', timestamp: ball.timestamp })));
}

const port = Number(process.env.PORT || 4000);
await connectDatabase();
await ensureMatch('demo');
startSimulator('demo');
server.listen(port, () => console.log(`Krikbuzz Live server listening on http://localhost:${port}`));
