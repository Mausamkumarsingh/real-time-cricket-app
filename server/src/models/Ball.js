import mongoose from 'mongoose';

const ballSchema = new mongoose.Schema({
  matchId: { type: String, required: true, index: true },
  innings: { type: Number, required: true },
  seq: { type: Number, required: true },
  over: { type: Number, required: true },
  ball: { type: Number, required: true },
  runs: { type: Number, required: true, min: 0 },
  extras: { type: String, enum: ['none', 'wide', 'noball'], default: 'none' },
  wicket: { type: Boolean, default: false },
  striker: String,
  bowler: String,
  scoreboard: mongoose.Schema.Types.Mixed,
  commentary: { type: String, default: '' },
  timestamp: { type: Date, default: Date.now }
});

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
export default mongoose.model('Ball', ballSchema);
