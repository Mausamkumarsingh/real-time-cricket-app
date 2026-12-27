import mongoose from 'mongoose';

const matchSchema = new mongoose.Schema({
  matchId: { type: String, required: true, unique: true, index: true },
  teams: { batting: String, bowling: String, battingShort: String, bowlingShort: String },
  innings: { type: Number, default: 1 },
  score: { type: Number, default: 0 },
  wickets: { type: Number, default: 0 },
  legalBalls: { type: Number, default: 0 },
  extras: { type: Number, default: 0 },
  target: { type: Number, default: 240 },
  striker: String,
  nonStriker: String,
  bowler: String,
  status: { type: String, default: 'LIVE' },
  venue: String,
  lastUpdated: { type: Date, default: Date.now }
});

export default mongoose.model('Match', matchSchema);
