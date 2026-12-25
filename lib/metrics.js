/**
 * 规则计算：把客户填的几项数字算成可核对的指标。
 * 这里只做确定性的算术与阈值判断，不调用大模型——数字必须能复算。
 */

/** 负债收入比（DSR）分档：阈值是教学设定，不是监管标准。 */
const DSR_LEVELS = [
  { upper: 0.4, level: '低', score: 0 },
  { upper: 0.5, level: '中', score: 1 },
  { upper: 0.6, level: '偏高', score: 2 },
  { upper: Infinity, level: '高', score: 3 },
];

/** 应急金覆盖月数分档：流动资产 ÷ 每月固定还款。 */
const EMERGENCY_LEVELS = [
  { lower: 6, level: '充足', score: 0 },
  { lower: 3, level: '一般', score: 1 },
  { lower: 1, level: '偏弱', score: 2 },
  { lower: 0, level: '很弱', score: 3 },
];

const OVERDUE_LEVELS = [
  { upper: 0, level: '无逾期', score: 0 },
  { upper: 2, level: '偶有逾期', score: 1 },
  { upper: 5, level: '多次逾期', score: 2 },
  { upper: Infinity, level: '逾期严重', score: 3 },
];

const INQUIRY_LEVELS = [
  { upper: 2, level: '正常', score: 0 },
  { upper: 5, level: '偏多', score: 1 },
  { upper: Infinity, level: '密集', score: 2 },
];

const LEVEL_TEXT = {
  A: '低风险',
  B: '中低风险',
  C: '中高风险',
  D: '高风险',
};

function dsrLevelOf(dsr) {
  const hit = DSR_LEVELS.find((lv) => dsr < lv.upper);
  return { level: hit.level, score: hit.score };
}

function emergencyLevelOf(months) {
  if (months === null) return { level: '不适用', score: 0 };
  const hit = EMERGENCY_LEVELS.find((lv) => months >= lv.lower);
  return { level: hit.level, score: hit.score };
}

function overdueLevelOf(times) {
  const hit = OVERDUE_LEVELS.find((lv) => times <= lv.upper);
  return { level: hit.level, score: hit.score };
}

function inquiryLevelOf(times) {
  const hit = INQUIRY_LEVELS.find((lv) => times <= lv.upper);
  return { level: hit.level, score: hit.score };
}

function levelOfScore(score) {
  if (score <= 1) return 'A';
  if (score <= 4) return 'B';
  if (score <= 7) return 'C';
  return 'D';
}

function toNumber(value, name) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new RangeError(`${name}必须是数字`);
  if (n < 0) throw new RangeError(`${name}不能是负数`);
  return n;
}

/**
 * 算出体检结果。
 * @param {{income:number,debt:number,newPayment:number,liquid:number,overdue24:number,inquiries3:number}} input
 */
export function computeRisk(input) {
  const income = toNumber(input.income, '月收入');
  const debt = toNumber(input.debt, '现有月还款');
  const newPayment = toNumber(input.newPayment, '本次申请月供');
  const liquid = toNumber(input.liquid, '可变现流动资产');
  const overdue24 = toNumber(input.overdue24, '近 24 个月逾期次数');
  const inquiries3 = toNumber(input.inquiries3, '近 3 个月征信查询次数');

  if (income <= 0) throw new RangeError('月收入必须大于 0');

  const totalMonthly = debt + newPayment;
  const dsr = totalMonthly / income;
  const emergencyMonths = totalMonthly > 0 ? liquid / totalMonthly : null;
  // 按 40% DSR 反推：这次最多还能承受多少月供
  const maxMonthly = Math.max(0, income * 0.4 - debt);

  const dsrPart = dsrLevelOf(dsr);
  const emergencyPart = emergencyLevelOf(emergencyMonths);
  const overduePart = overdueLevelOf(overdue24);
  const inquiryPart = inquiryLevelOf(inquiries3);

  let score = dsrPart.score + emergencyPart.score + overduePart.score + inquiryPart.score;
  let level = levelOfScore(score);

  // 一票否决：负债收入比超过 70%，或逾期 6 次及以上，直接判高风险
  const veto = [];
  if (dsr > 0.7) {
    level = 'D';
    veto.push('负债收入比超过 70%，按规则直接判为高风险');
  }
  if (overdue24 >= 6) {
    level = 'D';
    veto.push('近 24 个月逾期 6 次及以上，按规则直接判为高风险');
  }

  const notes = [];
  if (maxMonthly < newPayment) {
    notes.push(
      `申请的月供 ${newPayment.toFixed(0)} 元超过按 40% 负债收入比算出的上限 ${maxMonthly.toFixed(0)} 元，` +
        '建议下调申请金额或延长期限。'
    );
  }
  if (inquiryPart.score >= 1) {
    notes.push('近 3 个月征信查询偏多，可能是多头借贷的信号，需要补充说明用途。');
  }
  if (emergencyPart.score >= 2) {
    notes.push('可变现流动资产不足以覆盖 3 个月的还款，遇到收入中断时还款压力会明显上升。');
  }

  return {
    inputs: { income, debt, newPayment, liquid, overdue24, inquiries3 },
    metrics: {
      dsr,
      dsrLevel: dsrPart.level,
      emergencyMonths,
      emergencyLevel: emergencyPart.level,
      overdueLevel: overduePart.level,
      inquiryLevel: inquiryPart.level,
      totalMonthly,
      maxMonthly,
    },
    score,
    level,
    levelText: LEVEL_TEXT[level],
    veto,
    notes,
  };
}

/** 给大模型看的紧凑摘要：只给算好的数，禁止它自己算。 */
export function toPromptFacts(risk) {
  const m = risk.metrics;
  const emergency = m.emergencyMonths === null ? '（没有月还款，不适用）' : `${m.emergencyMonths.toFixed(1)} 个月`;
  return [
    `月收入 ${risk.inputs.income.toFixed(0)} 元`,
    `现有每月还款 ${risk.inputs.debt.toFixed(0)} 元`,
    `本次申请月供 ${risk.inputs.newPayment.toFixed(0)} 元`,
    `每月合计还款 ${m.totalMonthly.toFixed(0)} 元`,
    `负债收入比 ${(m.dsr * 100).toFixed(1)}%（档位：${m.dsrLevel}）`,
    `应急金可覆盖 ${emergency}（档位：${m.emergencyLevel}）`,
    `近 24 个月逾期 ${risk.inputs.overdue24} 次（档位：${m.overdueLevel}）`,
    `近 3 个月征信查询 ${risk.inputs.inquiries3} 次（档位：${m.inquiryLevel}）`,
    `按 40% 负债收入比反推，本次月供上限 ${m.maxMonthly.toFixed(0)} 元`,
    `规则判定：${risk.level} 档，${risk.levelText}，综合分 ${risk.score}`,
    risk.veto.length ? `一票否决：${risk.veto.join('；')}` : '一票否决：无',
  ].join('\n');
}
