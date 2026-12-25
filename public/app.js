const form = document.getElementById('form');
const errorBox = document.getElementById('error');
const submitBtn = document.getElementById('submit');
const result = document.getElementById('result');
const placeholder = document.getElementById('placeholder');

const SAMPLE = {
  income: 12000,
  debt: 2000,
  newPayment: 3000,
  liquid: 30000,
  overdue24: 1,
  inquiries3: 7,
};

function readForm() {
  const data = {};
  for (const el of form.elements) {
    if (el.name) data[el.name] = Number(el.value);
  }
  return data;
}

function metricCard(name, value, sub) {
  return `<div class="metric"><p class="name">${name}</p><p class="value">${value}</p><p class="sub">${sub}</p></div>`;
}

function render(data) {
  const { calc, narrative, model } = data;
  const m = calc.metrics;

  const levelEl = document.getElementById('level');
  levelEl.textContent = `${calc.level} · ${calc.levelText}`;
  levelEl.className = `level ${calc.level}`;
  document.getElementById('score').textContent = calc.score;

  const emergency = m.emergencyMonths === null ? '不适用' : `${m.emergencyMonths.toFixed(1)} 个月`;
  document.getElementById('metrics').innerHTML = [
    metricCard('负债收入比', `${(m.dsr * 100).toFixed(1)}%`, `档位：${m.dsrLevel}（每月合计还款 ${m.totalMonthly.toFixed(0)} 元）`),
    metricCard('应急金覆盖', emergency, `档位：${m.emergencyLevel}`),
    metricCard('近 24 个月逾期', `${calc.inputs.overdue24} 次`, `档位：${m.overdueLevel}`),
    metricCard('近 3 个月查询', `${calc.inputs.inquiries3} 次`, `档位：${m.inquiryLevel}`),
  ].join('');

  document.getElementById('cap').innerHTML =
    `按 40% 负债收入比反推，本次月供上限 <strong>${m.maxMonthly.toFixed(0)} 元</strong>` +
    (m.maxMonthly < calc.inputs.newPayment
      ? `，申请的 ${calc.inputs.newPayment.toFixed(0)} 元已经超出。`
      : `，申请的 ${calc.inputs.newPayment.toFixed(0)} 元在上限之内。`);

  const notes = [...calc.veto, ...calc.notes];
  const notesBox = document.getElementById('notes');
  notesBox.hidden = notes.length === 0;
  document.getElementById('note-list').innerHTML = notes.map((n) => `<li>${n}</li>`).join('');

  const status = document.getElementById('model-status');
  const text = document.getElementById('narrative-text');
  if (model.ok) {
    status.className = 'status ok';
    status.textContent = `以下解读由 ${model.name} 生成，数字全部来自上面的规则计算。`;
    text.textContent = narrative;
  } else {
    status.className = 'status bad';
    status.textContent = `模型未接入：${model.error}。下面没有解读文字——不用模板话冒充模型输出。`;
    text.textContent = '（无模型解读）';
  }

  placeholder.hidden = true;
  result.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.hidden = true;
  submitBtn.disabled = true;
  submitBtn.textContent = '正在生成…';
  try {
    const resp = await fetch('/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(readForm()),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || `请求失败（${resp.status}）`);
    render(data);
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.hidden = false;
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = '生成体检报告';
  }
});

document.getElementById('fill-sample').addEventListener('click', () => {
  for (const [key, value] of Object.entries(SAMPLE)) {
    form.elements[key].value = value;
  }
});
