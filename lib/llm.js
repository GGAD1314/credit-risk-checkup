/**
 * 大模型这一层：只负责把算好的数字翻译成中文解释。
 * 密钥只从环境变量读，代码里不出现任何密钥字面值。
 */
import { toPromptFacts } from './metrics.js';

const SYSTEM_PROMPT = [
  '你是一名银行客户经理的助手，负责把「规则已经算好」的风险体检结果写成一段中文说明。',
  '铁律：',
  '1. 只能使用用户消息里给出的数字，不得自己计算、换算或补充任何新数字；没给的数字一律不写。',
  '2. 不得承诺放贷结果，不写「一定能批」「保证通过」这类话；你只解释风险，不做授信决定。',
  '3. 不要给投资、理财、借贷产品的推荐。',
  '4. 输出纯文本，分三小段，每段以「判断」「风险点」「建议」开头，全文不超过 300 字。',
].join('\n');

export function readConfig(env = process.env) {
  return {
    apiKey: env.DEEPSEEK_API_KEY || '',
    baseUrl: (env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''),
    model: env.DEEPSEEK_MODEL || 'deepseek-flash',
  };
}

export function buildMessages(risk) {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        '下面是规则算出的体检结果，请据此写说明：',
        toPromptFacts(risk),
        '',
        '规则给出的提示（如果有，请体现在「风险点」里）：',
        risk.notes.length ? risk.notes.map((n) => `- ${n}`).join('\n') : '（无）',
      ].join('\n'),
    },
  ];
}

/**
 * 调用 DeepSeek。没配密钥、超时、接口报错，都如实返回 ok:false，绝不编一段话顶上。
 */
export async function explainWithModel(risk, config = readConfig(), fetchImpl = fetch) {
  if (!config.apiKey) {
    return { ok: false, error: '未配置 DEEPSEEK_API_KEY，只能显示规则计算的结果' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const resp = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: buildMessages(risk),
        temperature: 0.3,
        max_tokens: 600,
        stream: false,
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      return { ok: false, error: `模型接口返回 ${resp.status}：${text.slice(0, 200)}` };
    }

    const data = await resp.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) return { ok: false, error: '模型返回内容为空' };
    return { ok: true, model: config.model, text: content };
  } catch (err) {
    const reason = err.name === 'AbortError' ? '调用模型超时（25 秒）' : `调用模型失败：${err.message}`;
    return { ok: false, error: reason };
  } finally {
    clearTimeout(timer);
  }
}
