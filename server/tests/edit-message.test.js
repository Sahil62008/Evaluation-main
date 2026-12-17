const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');

let t, ann, bob, cat, chatId, a, b;

const send = (id, text) => new Promise((r) => a.emit('newMessage', { chatId, message: text, _id: id }, r));
const edit = (socket, messageId, content) => new Promise((r) => socket.emit('editMessage', { chatId, messageId, content }, r));

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	[a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
});
after(() => t.stop());

test('the sender edits a message and both people get it live, and it survives a reload', async () => {
	const id = '65f0000000000000000000a1';
	await send(id, 'helo');
	const toBob = t.waitFor(b, 'messageEdited');
	const toAnn = t.waitFor(a, 'messageEdited');
	const ack = await edit(a, id, '  hello  ');
	assert.equal(ack.ok, true);
	for (const m of await Promise.all([toBob, toAnn])) {
		assert.equal(m._id, id);
		assert.equal(m.content, 'hello');
		assert.ok(m.editedAt);
	}
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	const saved = body.messages.find((m) => m._id === id);
	assert.equal(saved.content, 'hello');
	assert.ok(saved.editedAt);
});

test('only the sender can edit', async () => {
	const id = '65f0000000000000000000a2';
	await send(id, 'mine');
	const ack = await edit(b, id, 'hacked');
	assert.equal(ack.ok, false);
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	assert.equal(body.messages.find((m) => m._id === id).content, 'mine');
});

test('a message older than 15 minutes cannot be edited', async () => {
	const id = '65f0000000000000000000a3';
	await send(id, 'old');
	await Message.updateOne({ _id: id }, { $set: { createdAt: new Date(Date.now() - 16 * 60 * 1000) } }, { timestamps: false, overwriteImmutable: true });
	assert.equal((await edit(a, id, 'new')).ok, false);
});

test('empty and over-long text is refused', async () => {
	const id = '65f0000000000000000000a4';
	await send(id, 'keep');
	assert.equal((await edit(a, id, '   ')).ok, false);
	assert.equal((await edit(a, id, 'x'.repeat(4001))).ok, false);
});

test('an outsider cannot edit, and an id from another chat is not found', async () => {
	const id = '65f0000000000000000000a5';
	await send(id, 'private');
	const c = await t.socketFor(cat.token);
	assert.equal((await edit(c, id, 'nope')).ok, false);

	// Cat and Bob have their own chat: Cat's edit must not reach Ann and Bob's message
	const other = (await t.api('POST', '/chats', { token: cat.token, body: { userId: bob.user._id } })).body.chat._id;
	const ack = await new Promise((r) => c.emit('editMessage', { chatId: other, messageId: id, content: 'nope' }, r));
	assert.equal(ack.ok, false);
});