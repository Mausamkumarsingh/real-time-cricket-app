export async function gemini(prompt, fallback) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return fallback;
  try {
    const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
    });
    if (!response.ok) return fallback;
    const data = await response.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || fallback;
  } catch {
    return fallback;
  }
}

export async function moderate(text) {
  const fallback = /\b(abuse|idiot|stupid|hate|kill|moron)\b/i.test(text) ? 'BLOCK' : 'ALLOW';
  return gemini(`Classify this cricket fan chat as ALLOW or BLOCK. Block threats and abusive hate. Reply only ALLOW or BLOCK. Text: ${JSON.stringify(text)}`, fallback);
}
