// ShopIQ storefront: catalogue, product details, cart, checkout, order history. All data via the API gateway.
const $ = (s) => document.querySelector(s);
const money = (c) => `₹${(c / 100).toFixed(2)}`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
let products = [];
let cart = JSON.parse(localStorage.getItem("shopiq_cart") || "{}");
const saveCart = () => { localStorage.setItem("shopiq_cart", JSON.stringify(cart)); $("#cartlink").textContent = `Cart (${Object.values(cart).reduce((a, b) => a + b, 0)})`; };
const toast = (m) => { const t = $("#toast"); t.textContent = m; t.style.display = "block"; setTimeout(() => (t.style.display = "none"), 2200); };

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) } });
  let body = null; try { body = await r.json(); } catch { /* non-JSON error */ }
  return { ok: r.ok, status: r.status, body, requestId: r.headers.get("x-request-id") };
}

async function loadProducts() {
  const r = await api("/api/products");
  if (!r.ok) throw new Error(r.body?.detail || `HTTP ${r.status}`);
  products = r.body;
}

const views = {
  async "/"() {
    try { await loadProducts(); } catch (e) { return `<div class="err">Catalogue unavailable: ${esc(e.message)}</div>`; }
    return `<section class="hero"><div><p class="eyebrow">ShopIQ test store</p><h1>Everyday things, delivered fast</h1>
      <p>Pick a product, add it to your cart and check out. Every order is real inside this test system.</p></div><div class="hero-art" aria-hidden="true">🛍️</div></section>
      <h2 class="section">Catalogue</h2><div class="grid">${products.map((p) => `
      <div class="card"><div class="emoji">${p.image}</div><span class="cat">${esc(p.category)}</span><a href="#/product/${p.id}"><strong>${esc(p.name)}</strong></a>
      <div class="row"><span class="price">${money(p.price_cents)}</span><button data-add="${p.id}">Add to cart</button></div></div>`).join("")}</div>`;
  },
  async "/product"(id) {
    try { if (!products.length) await loadProducts(); } catch (e) { return `<div class="err">${esc(e.message)}</div>`; }
    const p = products.find((x) => x.id == id); if (!p) return `<div class="err">Product not found</div>`;
    return `<div class="card" style="max-width:520px"><div class="emoji">${p.image}</div><h2>${esc(p.name)}</h2>
      <p>${esc(p.description)}</p><p class="muted">SKU ${esc(p.sku)}</p><span class="price">${money(p.price_cents)}</span>
      <button data-add="${p.id}">Add to cart</button></div>`;
  },
  async "/cart"() {
    try { if (!products.length) await loadProducts(); } catch (e) { return `<div class="err">${esc(e.message)}</div>`; }
    const lines = Object.entries(cart).map(([id, q]) => ({ p: products.find((x) => x.id == id), q })).filter((l) => l.p);
    if (!lines.length) return `<h1>Cart</h1><p>Your cart is empty. <a href="#/">Browse products</a></p>`;
    const total = lines.reduce((a, l) => a + l.p.price_cents * l.q, 0);
    return `<h1>Cart</h1><table><tr><th>Product</th><th>Qty</th><th>Subtotal</th></tr>${lines.map((l) => `
      <tr><td>${l.p.image} ${esc(l.p.name)}</td><td class="qty"><button class="secondary" data-dec="${l.p.id}">−</button>${l.q}
      <button class="secondary" data-inc="${l.p.id}">+</button></td><td>${money(l.p.price_cents * l.q)}</td></tr>`).join("")}
      <tr><th colspan="2">Total</th><th>${money(total)}</th></tr></table><p><a href="#/checkout"><button>Proceed to checkout</button></a></p>`;
  },
  async "/checkout"() {
    if (!Object.keys(cart).length) return `<p>Cart is empty.</p>`;
    try { if (!products.length) await loadProducts(); } catch { /* summary is optional */ }
    const lines = Object.entries(cart).map(([id, q]) => ({ p: products.find((x) => x.id == id), q })).filter((l) => l.p);
    const total = lines.reduce((a, l) => a + l.p.price_cents * l.q, 0);
    return `<h1>Checkout</h1><div class="checkout"><form id="checkout" class="panel"><h2>Your details</h2>
      <label>Name<input name="name" required value="Test Customer"></label>
      <label>Email<input name="email" type="email" required value="test.customer@shopiq.test"></label>
      <h2>Payment</h2><div class="paycard" aria-hidden="true"><span>TEST CARD</span><b>4242 4242 4242 4242</b><small>Test data only · no real payment</small></div>
      <label>Card number<input name="card" required pattern="[0-9]{12,19}" value="4242424242424242" inputmode="numeric"></label>
      <button id="pay">Place order</button></form>
      <aside class="panel summary"><h2>Order summary</h2>${lines.map((l) => `<div class="line"><span>${l.p.image} ${esc(l.p.name)} × ${l.q}</span><span>${money(l.p.price_cents * l.q)}</span></div>`).join("")}
      ${lines.length ? `<div class="line total"><span>Total</span><span>${money(total)}</span></div>` : ""}</aside></div><div id="result"></div>`;
  },
  async "/orders"() {
    const email = localStorage.getItem("shopiq_email") || "test.customer@shopiq.test";
    const r = await api(`/api/orders?email=${encodeURIComponent(email)}`);
    if (!r.ok) return `<h1>Order history</h1><div class="err">Order history unavailable: ${esc(r.body?.detail || r.status)}</div>`;
    if (!r.body.length) return `<h1>Order history</h1><p>No orders yet.</p>`;
    return `<h1>Order history</h1><table><tr><th>Order</th><th>Status</th><th>Total</th><th>Placed</th><th>Reason</th></tr>${r.body.map((o) => `
      <tr><td><code>${o.id.slice(0, 8)}</code></td><td><span class="badge ${o.status}">${o.status}</span></td>
      <td>${money(o.total_cents)}</td><td>${new Date(o.created_at).toLocaleString()}</td><td class="muted">${esc(o.failure_reason || "")}</td></tr>`).join("")}</table>`;
  },
};

async function render() {
  const [, route, arg] = location.hash.replace(/^#/, "").split("/");
  const fn = views["/" + (route || "")] || views["/"];
  $("#view").innerHTML = "<p class='muted'>Loading…</p>";
  $("#view").innerHTML = await fn(arg);
  saveCart();
}

document.addEventListener("click", (e) => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.add) { cart[t.dataset.add] = Math.min((cart[t.dataset.add] || 0) + 1, 20); saveCart(); toast("Added to cart"); }
  if (t.dataset.inc) { cart[t.dataset.inc] = Math.min(cart[t.dataset.inc] + 1, 20); saveCart(); render(); }
  if (t.dataset.dec) { cart[t.dataset.dec] -= 1; if (cart[t.dataset.dec] <= 0) delete cart[t.dataset.dec]; saveCart(); render(); }
});

document.addEventListener("submit", async (e) => {
  if (e.target.id !== "checkout") return;
  e.preventDefault();
  const f = new FormData(e.target); const btn = $("#pay"); btn.disabled = true; btn.textContent = "Processing…";
  localStorage.setItem("shopiq_email", f.get("email"));
  const key = crypto.randomUUID(); // idempotency key: retries of this submission never create a second order
  const r = await api("/api/checkout", { method: "POST", headers: { "idempotency-key": key }, body: JSON.stringify({
    customer_name: f.get("name"), customer_email: f.get("email"), card_number: f.get("card"),
    items: Object.entries(cart).map(([id, q]) => ({ product_id: Number(id), quantity: q })) }) });
  btn.disabled = false; btn.textContent = "Place order";
  if (r.ok && r.body.status === "paid") {
    cart = {}; saveCart();
    $("#result").innerHTML = `<div class="ok"><strong>Order confirmed.</strong> Order <code>${r.body.order_id}</code>, total ${money(r.body.total_cents)}.<br><span class="muted">Request ID ${esc(r.requestId)}</span></div>`;
  } else {
    const msg = r.body?.detail || (typeof r.body === "object" ? JSON.stringify(r.body) : `HTTP ${r.status}`);
    $("#result").innerHTML = `<div class="err"><strong>Checkout failed</strong> (HTTP ${r.status}${r.body?.status ? ", " + esc(r.body.status) : ""}): ${esc(typeof msg === "string" ? msg : JSON.stringify(msg))}<br><span class="muted">Request ID ${esc(r.requestId)}</span></div>`;
  }
});

window.addEventListener("hashchange", render);
render();
