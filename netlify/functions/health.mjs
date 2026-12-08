const ALLOWED_VOICES = {
  "ka-GE-GiorgiNeural": "Giorgi (ქართული მამაკაცის ხმა)",
  "ka-GE-EkaNeural": "Eka (ქართული ქალის ხმა)",
};

export default async () => {
  return new Response(
    JSON.stringify({
      ok: true,
      engine: "edge-tts-v2-native",
      platform: "netlify",
      default_voice: "ka-GE-GiorgiNeural",
      voices: ALLOWED_VOICES,
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      },
    }
  );
};

export const config = {
  path: "/api/health",
};
