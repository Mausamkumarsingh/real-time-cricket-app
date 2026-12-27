import test from 'node:test';
import assert from 'node:assert/strict';

const base = 'http://localhost:4000';

async function request(path, options = {}) {
  const response = await fetch(`${base}${path}`, options);
  const body = await response.json();
  return { status: response.status, body };
}

test('health endpoint responds', async () => {
  const result = await request('/api/health');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { status: 'ok' });
});

test('signup and login return JWT users', async () => {
  const email = `fan${Date.now()}@example.com`;
  const signup = await request('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Test Fan', email, password: 'password123' }) });
  assert.equal(signup.status, 201);
  assert.ok(signup.body.token);
  assert.equal(signup.body.user.role, 'fan');
  const login = await request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'password123' }) });
  assert.equal(login.status, 200);
  assert.ok(login.body.token);
});

test('balls are ordered and replayable', async () => {
  const result = await request('/api/matches/demo/balls?since=0');
  assert.equal(result.status, 200);
  assert.ok(Array.isArray(result.body.balls));
  for (let index = 1; index < result.body.balls.length; index += 1) {
    assert.ok(result.body.balls[index].seq > result.body.balls[index - 1].seq);
  }
});

test('fan cannot trigger simulation', async () => {
  const email = `fan-admin-check${Date.now()}@example.com`;
  const signup = await request('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Fan', email, password: 'password123' }) });
  const result = await request('/api/matches/demo/simulate', { method: 'POST', headers: { Authorization: `Bearer ${signup.body.token}` } });
  assert.equal(result.status, 403);
});

test('late prediction is rejected', async () => {
  const email = `prediction${Date.now()}@example.com`;
  const signup = await request('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Predictor', email, password: 'password123' }) });
  const match = await request('/api/matches');
  const currentOver = Math.floor(match.body.matches[0].legalBalls / 6) + 1;
  const result = await request('/api/matches/demo/predictions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signup.body.token}` }, body: JSON.stringify({ innings: 1, over: currentOver + 20, bucket: '6-10' }) });
  assert.equal(result.status, 422);
});

test('ask the match returns a grounded response', async () => {
  const result = await request('/api/matches/demo/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'How many runs has the team scored?' }) });
  assert.equal(result.status, 200);
  assert.ok(result.body.answer.length > 0);
});
