const ALLOWED_VOICES = {
  "ka-GE-GiorgiNeural": "Giorgi (ქართული მამაკაცის ხმა)",
  "ka-GE-EkaNeural": "Eka (ქართული ქალის ხმა)",
};

export default function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.status(200).json({
    ok: true,
    engine: "edge-tts-v2-native",
    platform: "vercel",
    default_voice: "ka-GE-GiorgiNeural",
    voices: ALLOWED_VOICES,
  });
}
