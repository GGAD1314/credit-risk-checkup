import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRisk, toPromptFacts } from '../lib/metrics.js';
import { buildMessages, readConfig, explainWithModel } from '../lib/llm.js';

const base = { income: 10000, debt: 2000, newPayment: 2000, liquid: 30000, overdue24: 0, inquiries3: 1 };

test('负债收入比：每月合计还款 ÷ 月收入', () => {
  const r = computeRisk(base);
  assert.equal(r.metrics.totalMonthly, 4000);
  assert.ok(Math.abs(r.metrics.dsr - 0.4) < 1e-9);
  assert.equal(r.metrics.dsrLevel, '中');
});

test('应急金月数：流动资产 ÷ 每月合计还款', () => {
  const r = computeRisk(base);
  assert.equal(r.metrics.emergencyMonths, 7.5);
  assert.equal(r.metrics.emergencyLevel, '充足');
});

test('建议月供上限：按 40% 反推后减去已有还款', () => {
  const r = computeRisk(base);
  assert.equal(r.metrics.maxMonthly, 2000);
});

test('三好客户判 A 档', () => {
  const r = computeRisk({ income: 20000, debt: 1000, newPayment: 2000, liquid: 120000, overdue24: 0, inquiries3: 0 });
  assert.equal(r.level, 'A');
  assert.equal(r.levelText, '低风险');
});

test('逾期多、查询密集、负债高：判 D 档并给出一票否决理由', () => {
  const r = computeRisk({ income: 8000, debt: 3000, newPayment: 3000, liquid: 2000, overdue24: 7, inquiries3: 9 });
  assert.equal(r.level, 'D');
  assert.ok(r.veto.length >= 1);
  assert.match(r.veto.join(''), /逾期 6 次及以上/);
});

test('负债收入比超过 70%：直接判 D', () => {
  const r = computeRisk({ income: 5000, debt: 2000, newPayment: 2000, liquid: 50000, overdue24: 0, inquiries3: 0 });
  assert.ok(r.metrics.dsr > 0.7);
  assert.equal(r.level, 'D');
  assert.match(r.veto.join(''), /超过 70%/);
});

test('申请月供超过上限：给一条可读的提示', () => {
  const r = computeRisk({ ...base, newPayment: 5000 });
  assert.ok(r.notes.some((n) => n.includes('超过按 40% 负债收入比算出的上限')));
});

test('月收入为 0 或负数：直接报错，不返回 NaN', () => {
  assert.throws(() => computeRisk({ ...base, income: 0 }), RangeError);
  assert.throws(() => computeRisk({ ...base, debt: -1 }), RangeError);
});

test('没有月还款时应急金月数为 null（不适用），不出现除零', () => {
  const r = computeRisk({ ...base, debt: 0, newPayment: 0, liquid: 50000 });
  assert.equal(r.metrics.emergencyMonths, null);
  assert.equal(r.metrics.emergencyLevel, '不适用');
});

test('给模型的摘要里带着算好的数字，且标明档位', () => {
  const facts = toPromptFacts(computeRisk(base));
  assert.match(facts, /负债收入比 40\.0%/);
  assert.match(facts, /本次月供上限 2000 元/);
  assert.match(facts, /规则判定：/);
});

test('读配置：默认值可用，密钥为空就是空', () => {
  const cfg = readConfig({});
  assert.equal(cfg.baseUrl, 'https://api.deepseek.com');
  assert.equal(cfg.model, 'deepseek-flash');
  assert.equal(cfg.apiKey, '');
});

test('提示词：系统消息里写明了不许自己算数', () => {
  const messages = buildMessages(computeRisk(base));
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /不得自己计算/);
  assert.match(messages[1].content, /负债收入比 40\.0%/);
  assert.match(messages[1].content, /本次月供上限 2000 元/);
});

test('没配密钥：如实返回失败，不编造解读', async () => {
  const r = await explainWithModel(computeRisk(base), { apiKey: '', baseUrl: 'x', model: 'y' });
  assert.equal(r.ok, false);
  assert.match(r.error, /DEEPSEEK_API_KEY/);
});

test('模型接口报错：返回失败并把状态码带出来', async () => {
  const fake = async () => new Response('bad gateway', { status: 502 });
  const r = await explainWithModel(computeRisk(base), { apiKey: 'k', baseUrl: 'https://example.com', model: 'm' }, fake);
  assert.equal(r.ok, false);
  assert.match(r.error, /502/);
});

test('模型正常返回：取第一条内容，带上模型名', async () => {
  const fake = async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: '判断：……' } }] }), { status: 200 });
  const r = await explainWithModel(computeRisk(base), { apiKey: 'k', baseUrl: 'https://example.com', model: 'deepseek-flash' }, fake);
  assert.equal(r.ok, true);
  assert.equal(r.text, '判断：……');
  assert.equal(r.model, 'deepseek-flash');
});
