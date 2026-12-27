import mongoose from 'mongoose';
import User from './models/User.js';
import Match from './models/Match.js';
import Ball from './models/Ball.js';
import Prediction from './models/Prediction.js';
import Chat from './models/Chat.js';

const memory = { users: [], matches: new Map(), balls: new Map(), predictions: [], chats: [] };
export const mongoReady = () => mongoose.connection.readyState === 1;

function memoryId() { return (memory.users.length + 1).toString().padStart(24, '0'); }

export async function findUserByEmail(email) {
  if (mongoReady()) return User.findOne({ email: email.toLowerCase() });
  return memory.users.find((user) => user.email === email.toLowerCase()) || null;
}

export async function findUserById(id) {
  if (mongoReady()) return User.findById(id);
  return memory.users.find((user) => String(user._id) === String(id)) || null;
}

export async function createUser(data) {
  if (mongoReady()) return User.create(data);
  const user = { _id: memoryId(), role: 'fan', createdAt: new Date(), ...data };
  memory.users.push(user);
  return user;
}

export function publicUser(user) {
  return { id: String(user._id), name: user.name, email: user.email, role: user.role, createdAt: user.createdAt };
}

export async function ensureMatch(matchId) {
  if (mongoReady()) {
    let match = await Match.findOne({ matchId });
    if (!match) {
      match = await Match.create({
        matchId,
        teams: { batting: 'Mumbai Indians', bowling: 'Chennai Super Kings', battingShort: 'MI', bowlingShort: 'CSK' },
        innings: 1, score: 78, wickets: 2, legalBalls: 42, extras: 4, target: 240,
        striker: 'Rohit Sharma', nonStriker: 'Suryakumar Yadav', bowler: 'Ravindra Jadeja',
        status: 'LIVE', venue: 'Wankhede Stadium, Mumbai'
      });
    }
    return match;
  }
  if (!memory.matches.has(matchId)) memory.matches.set(matchId, {
    matchId, teams: { batting: 'Mumbai Indians', bowling: 'Chennai Super Kings', battingShort: 'MI', bowlingShort: 'CSK' },
    innings: 1, score: 78, wickets: 2, legalBalls: 42, extras: 4, target: 240,
    striker: 'Rohit Sharma', nonStriker: 'Suryakumar Yadav', bowler: 'Ravindra Jadeja',
    status: 'LIVE', venue: 'Wankhede Stadium, Mumbai', lastUpdated: new Date()
  });
  return memory.matches.get(matchId);
}

export async function saveMatch(match) {
  if (mongoReady()) return match.save();
  memory.matches.set(match.matchId, match);
  return match;
}

export async function nextSeq(matchId) {
  if (mongoReady()) {
    const latest = await Ball.findOne({ matchId }).sort({ seq: -1 }).select('seq').lean();
    return (latest?.seq || 0) + 1;
  }
  const balls = memory.balls.get(matchId) || [];
  return balls.length ? balls.at(-1).seq + 1 : 1;
}

export async function saveBall(ball) {
  if (mongoReady()) {
    try { return await Ball.create(ball); } catch (error) { if (error.code === 11000) return null; throw error; }
  }
  const balls = memory.balls.get(ball.matchId) || [];
  if (balls.some((item) => item.seq === ball.seq)) return null;
  balls.push({ ...ball, timestamp: ball.timestamp || new Date() });
  memory.balls.set(ball.matchId, balls);
  return balls.at(-1);
}

export async function updateBallCommentary(matchId, seq, commentary) {
  if (mongoReady()) {
    const Ball = (await import('./models/Ball.js')).default;
    await Ball.updateOne({ matchId, seq }, { $set: { commentary } });
    return;
  }
  const balls = memory.balls.get(matchId) || [];
  const ball = balls.find((item) => item.seq === seq);
  if (ball) ball.commentary = commentary;
}

export async function getBalls(matchId, since = 0) {
  if (mongoReady()) return Ball.find({ matchId, seq: { $gt: Number(since) } }).sort({ seq: 1 }).lean();
  return (memory.balls.get(matchId) || []).filter((ball) => ball.seq > Number(since)).sort((a, b) => a.seq - b.seq);
}

export async function createPrediction(data) {
  if (mongoReady()) {
    try { return await Prediction.create(data); } catch (error) { if (error.code === 11000) return null; throw error; }
  }
  const duplicate = memory.predictions.find((item) => String(item.userId) === String(data.userId) && item.matchId === data.matchId && item.innings === data.innings && item.over === data.over);
  if (duplicate) return null;
  const prediction = { _id: memoryId(), points: null, createdAt: new Date(), ...data };
  memory.predictions.push(prediction);
  return prediction;
}

export async function scoreOver(matchId, innings, over) {
  if (mongoReady()) {
    const balls = await Ball.find({ matchId, innings, over }).lean();
    const actualRuns = balls.reduce((sum, ball) => sum + ball.runs, 0);
    const bucket = actualRuns <= 5 ? '0-5' : actualRuns <= 10 ? '6-10' : '11+';
    const predictions = await Prediction.find({ matchId, innings, over, points: null });
    for (const prediction of predictions) {
      const buckets = ['0-5', '6-10', '11+'];
      prediction.points = prediction.bucket === bucket ? 10 : Math.abs(buckets.indexOf(prediction.bucket) - buckets.indexOf(bucket)) === 1 ? 3 : 0;
      await prediction.save();
    }
  } else {
    const balls = (memory.balls.get(matchId) || []).filter((ball) => ball.innings === innings && ball.over === over);
    const actualRuns = balls.reduce((sum, ball) => sum + ball.runs, 0);
    const bucket = actualRuns <= 5 ? '0-5' : actualRuns <= 10 ? '6-10' : '11+';
    const buckets = ['0-5', '6-10', '11+'];
    memory.predictions.filter((item) => item.matchId === matchId && item.innings === innings && item.over === over && item.points == null).forEach((item) => {
      item.points = item.bucket === bucket ? 10 : Math.abs(buckets.indexOf(item.bucket) - buckets.indexOf(bucket)) === 1 ? 3 : 0;
    });
  }
}

export async function getLeaderboard(matchId) {
  if (mongoReady()) {
    const rows = await Prediction.aggregate([
      { $match: { matchId } },
      { $group: { _id: '$userId', points: { $sum: { $ifNull: ['$points', 0] } } } },
      { $sort: { points: -1 } }
    ]);
    const output = [];
    for (const row of rows) {
      const user = await User.findById(row._id).select('name').lean();
      if (user) output.push({ name: user.name, points: row.points });
    }
    return output;
  }
  const totals = new Map();
  for (const item of memory.predictions.filter((item) => item.matchId === matchId)) {
    totals.set(String(item.userId), (totals.get(String(item.userId)) || 0) + (item.points || 0));
  }
  return [...totals].map(([id, points]) => ({ name: memory.users.find((user) => String(user._id) === id)?.name || 'Fan', points })).sort((a, b) => b.points - a.points);
}

export async function getPredictions(matchId, userId) {
  if (mongoReady()) return Prediction.find({ matchId, ...(userId ? { userId } : {}) }).sort({ createdAt: -1 }).lean();
  return memory.predictions.filter((item) => item.matchId === matchId && (!userId || String(item.userId) === String(userId))).sort((a, b) => b.createdAt - a.createdAt);
}

export async function getChats(matchId, limit = 50) {
  if (mongoReady()) return Chat.find({ matchId }).sort({ timestamp: -1 }).limit(limit).lean();
  return memory.chats.filter((item) => item.matchId === matchId).slice(-limit).reverse();
}

export async function addChat(data) {
  if (mongoReady()) return Chat.create(data);
  const chat = { _id: memoryId(), timestamp: new Date(), ...data }; memory.chats.push(chat); return chat;
}
