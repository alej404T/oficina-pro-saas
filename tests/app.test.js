import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app, db } from '../server.js';

after(() => db.close());

async function login(email, password) {
  const res = await request(app).post('/api/login').send({ email, password });
  assert.equal(res.status, 200);
  return res.body.token;
}

test('owner can see dashboard and mechanics from own workshop', async () => {
  const token = await login('dono', 'teste123');
  const dash = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${token}`);
  assert.equal(dash.status, 200);
  const users = await request(app).get('/api/users?role=mechanic').set('Authorization', `Bearer ${token}`);
  assert.equal(users.status, 200);
  assert.ok(users.body.users.some(u => u.name === 'Daniel'));
});

test('mechanic only creates service for himself', async () => {
  const token = await login('daniel', 'teste123');
  const me = await request(app).get('/api/me').set('Authorization', `Bearer ${token}`);
  const res = await request(app).post('/api/services').set('Authorization', `Bearer ${token}`).send({
    plate: 'abc1d23',
    serviceOrder: '',
    mechanicId: me.body.user.id,
    laborValue: 120,
    description: 'Troca de oleo e revisao de freios.'
  });
  assert.equal(res.status, 201);
  const list = await request(app).get('/api/services').set('Authorization', `Bearer ${token}`);
  assert.equal(list.status, 200);
  assert.ok(list.body.services.every(s => s.mechanic_id === me.body.user.id));
  assert.equal(list.body.services[0].commission_percent, 40);
  assert.equal(list.body.services[0].commission_value, 48);
});

test('admin can create another workshop', async () => {
  const token = await login('admin', 'teste123');
  const name = `Oficina Teste ${Date.now()}`;
  const res = await request(app).post('/api/workshops').set('Authorization', `Bearer ${token}`).send({ name });
  assert.equal(res.status, 201);
  const created = db.prepare('SELECT name FROM workshops WHERE id = ?').get(res.body.id);
  assert.equal(created.name, name);
});

test('pdf export is protected and returns a pdf', async () => {
  const token = await login('dono', 'teste123');
  const services = await request(app).get('/api/services').set('Authorization', `Bearer ${token}`);
  const id = services.body.services[0].id;
  const pdf = await request(app).get(`/api/services/${id}/pdf`).set('Authorization', `Bearer ${token}`);
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers['content-type'], /pdf/);
});

test('owner can export conference pdfs by service and full table', async () => {
  const token = await login('dono', 'teste123');
  const today = new Date().toISOString().slice(0, 10);
  for (const type of ['services', 'table']) {
    const pdf = await request(app)
      .get(`/api/reports/conference.pdf?start=${today}&end=${today}&type=${type}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers['content-type'], /pdf/);
  }
});
