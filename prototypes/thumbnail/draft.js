export function nextDraft(previous, prior, latest) {
  const unchanged =
    prior.audio === latest.audio && prior.times.join() === latest.times.join();
  return {
    ...structuredClone(previous),
    reviewed: unchanged && previous.reviewed,
  };
}
export function replaceSelection({ text, start, end }, replacement) {
  return text.slice(0, start) + replacement + text.slice(end);
}
export function suggestions({ field, text, start, end }, ideas, client) {
  const original = text.slice(start, end);
  const partial = start > 0 || end < text.length;
  const phrases = [
    original
      .replace(/The Future of/i, "What's Next for")
      .replace(/AI-First/i, "AI-Led")
      .replace(/Reflecting on/i, "Looking Back at")
      .replace(/the next era/i, "the future")
      .replace(/sportsbook trading/i, "Sportsbook Pricing")
      .replace(/the world cup/i, "the World Cup tournament"),
    original
      .replace(/The Future of/i, "The Outlook for")
      .replace(/AI-First/i, "AI-Driven")
      .replace(/Reflecting on/i, "Revisiting")
      .replace(/live match centre/i, "real-time match centre"),
  ];
  const options =
    partial && field !== "body"
      ? phrases
      : field === "title"
        ? ideas
        : field === "sub"
          ? [
              client.company + " in focus",
              client.company + " at " + client.show,
              "A closer look at live betting",
            ]
          : [
              original
                .replace(
                  /what will the next generation of sportsbooks look like\?/i,
                  "Where are sportsbooks heading?",
                )
                .replace(/joins iGaming Business to discuss/i, "explores")
                .replace(
                  /the technology behind live betting/i,
                  "live betting technology",
                )
                .replace(/demonstrates its/i, "showcases its")
                .replace(/joins us at/i, "speaks at")
                .replace(/personalised experiences/i, "tailored experiences"),
              original
                .replace(/the next generation of/i, "tomorrow’s")
                .replace(/discuss/i, "examine")
                .replace(/demonstrates/i, "presents")
                .replace(/keep pace with/i, "follow")
                .replace(/technology/i, "tech"),
              original.split(/(?<=[.?!])\s+/)[0],
            ];
  const choices = [...new Set(options)].filter((t) => t && t !== original);
  return choices;
}
