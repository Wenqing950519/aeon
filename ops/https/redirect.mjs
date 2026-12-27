// Only the HTTP route reaches this Worker. HTTPS still goes straight to the AEON custom domain.
const { URL, Response } = globalThis;

export default {
  fetch(request) {
    const url = new URL(request.url);
    if (url.origin !== 'http://aeon.lisheng.cv') return new Response(null, { status: 404 });
    url.protocol = 'https:';
    return Response.redirect(url.href, 308);
  },
};
