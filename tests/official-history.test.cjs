const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../past.html'), 'utf8');
const script = new vm.Script(html.split('<main').at(-1).split('<script>')[1].split('</script>')[0]);
const historyKey = 'itp_official_v2';
const previousAnswer = { ok: true, choice: 'ウ', attempts: 2, confidence: 3,
  updated: '2026-11-29T09:00:00.000Z', seconds: 12 };

function fixture() {
  const storage = new Map([[historyKey, JSON.stringify({ '7-1': previousAnswer })]]);
  return {
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    history: () => JSON.parse(storage.get(historyKey)),
  };
}

function openTab(localStorage, locks) {
  const elements = new Map();
  const document = {
    createElement: () => ({ style: {}, append() {} }),
    getElementById(id) {
      if (!elements.has(id)) {
        elements.set(id, {
          value: ({ mode: 'random', conf: '2' })[id] ?? '',
          replaceChildren() {},
          addEventListener() {},
          append() {},
          scrollIntoView() {},
        });
      }
      return elements.get(id);
    },
  };
  const context = vm.createContext({ document, localStorage, navigator: { locks },
    window: { scrollTo() {}, addEventListener() {} } });
  script.runInContext(context);
  return (number, choice) => {
    return vm.runInContext(
      'session = {queue: [["8", questionNumber]], pos: 0, answer: null, answers: {}};'
      + 'feedback = () => {}; answer(choice);',
      Object.assign(context, { questionNumber: number, choice }),
    );
  };
}

test('a single tab saves an answer and retains existing history', async () => {
  const { localStorage, history } = fixture();
  await openTab(localStorage)(1, 'ア');
  assert.deepEqual(history()['7-1'], previousAnswer);
  assert.equal(history()['8-1'].choice, 'ア');
});

test('two open tabs retain both answers and existing history', async () => {
  const { localStorage, history } = fixture();
  const first = openTab(localStorage);
  const second = openTab(localStorage);
  await first(1, 'ア');
  assert.equal(history()['8-1'].choice, 'ア', 'The first answer was saved initially');
  await second(2, 'イ');

  const saved = history();
  assert.deepEqual(saved['7-1'], previousAnswer);
  assert.equal(saved['8-2'].choice, 'イ');
  assert.equal(saved['8-1']?.choice, 'ア', 'The second tab must preserve the first answer');
});

test('overlapping saves of the same question count both answers', async () => {
  const { localStorage, history } = fixture();
  let pending = Promise.resolve();
  const requests = [];
  const locks = {
    request(name, update) {
      requests.push(name);
      const result = pending.then(update);
      pending = result.catch(() => {});
      return result;
    },
  };
  const first = openTab(localStorage, locks);
  const second = openTab(localStorage, locks);
  await Promise.all([first(1, 'ア'), second(1, 'イ')]);

  assert.deepEqual(requests, ['neet-labs-itpassport-study', 'neet-labs-itpassport-study']);
  assert.deepEqual(history()['7-1'], previousAnswer);
  assert.equal(history()['8-1'].attempts, 2);
  assert.equal(history()['8-1'].choice, 'イ');
});

test('a failed history write leaves existing records intact and permits retry', async () => {
  const { localStorage, history } = fixture();
  const setItem = localStorage.setItem;
  let failHistoryWrite = true;
  localStorage.setItem = (key, value) => {
    if (key === historyKey && failHistoryWrite) throw Error('Storage unavailable');
    setItem(key, value);
  };
  const answer = openTab(localStorage);
  await answer(1, 'ア');
  assert.deepEqual(history(), { '7-1': previousAnswer });

  failHistoryWrite = false;
  await answer(1, 'ア');
  assert.deepEqual(history()['7-1'], previousAnswer);
  assert.equal(history()['8-1'].attempts, 1);
});
