// A public pull request preview must never collect credentials, send jobs,
// proxy cookies or present itself as a healthy production installation.
export default {
  fetch(request: Request) {
    const path = new URL(request.url).pathname;
    const headers = { "Cache-Control": "no-store" };
    if (request.method === "GET") {
      if (path === "/api/mode")
        return Response.json(
          { demo: false, setup: false, brand: null, available: false },
          { headers },
        );
      if (path === "/api/data")
        return Response.json(
          { error: "Sign-in disabled for previews" },
          { status: 401, headers },
        );
    }
    return Response.json(
      { error: "This preview does not have access to live services." },
      { status: 403, headers },
    );
  },
} satisfies ExportedHandler;
