import mongoose from 'mongoose';

const predictionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  matchId: { type: String, required: true, index: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  bucket: { type: String, enum: ['0-5', '6-10', '11+'], required: true },
  points: { type: Number, default: null },
  createdAt: { type: Date, default: Date.now }
});

predictionSchema.index({ userId: 1, matchId: 1, innings: 1, over: 1 }, { unique: true });
export default mongoose.model('Prediction', predictionSchema);
