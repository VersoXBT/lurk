"use strict";

// All launches, balances and trades are simulated. Only the KOL profile art,
// display names and directory sources come from the local public snapshot.
function createDemoFeed(onTrade, stopAudio) {
  const rows = document.getElementById("rows");
  const pause = document.getElementById("pause");
  const status = document.getElementById("feed-status");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const assets = [
    ["luma", "Afterglow", "FY7…pump"], ["drift", "Snowdrift", "Tu2…pump"],
    ["astra", "Astral Picnic", "EPu…nqC9"], ["miso", "Sunset Cat", "EWx…pump"],
    ["tide", "Jelly Tide", "5CR…mJW"], ["nova", "Supernova", "BTw…pump"],
    ["sprig", "Sprout Club", "6nT…uRs9"]
  ];
  const icon = id => '<svg aria-hidden="true"><use href="#' + id + '"/></svg>';
  const lane = document.createElement("div");
  lane.className = "lane";
  const header = document.createElement("div");
  header.className = "market-head";
  header.innerHTML = '<h3><svg aria-hidden="true"><use href="#pulse"/></svg>New Pairs</h3><span class="meter-label">DEV + SIDES</span>' +
    '<div class="meter-modes" role="group" aria-label="DEV and SIDES animation"></div>';
  const root = document.createElement("div");
  root.className = "token-list";
  root.role = "group";
  root.setAttribute("aria-label", "New Pairs");
  lane.append(header, root);
  rows.append(lane);
  const cards = [];
  let selected, step = 0, serial = 0, countdown = 4, nextAsset = 3;
  let paused = reduced.matches, inView = true, timer, awaitingPreview = false;
  let trader = 0, pinned = false;
  let meterCard, ticks = 0;
  const meterOptions = PulseSettings.read();
  const modes = header.querySelector(".meter-modes");
  const volumeSwitch = document.getElementById("show-real-v");
  const locateVolume = document.getElementById("locate-volume");
  const volumeThumb = document.getElementById("volume-thumb");
  const volumeTicker = document.getElementById("volume-ticker");
  const volumeTotal = document.getElementById("volume-total");
  const volumeDeployer = document.getElementById("volume-deployer");
  const volumeSides = document.getElementById("volume-sides");
  const volumeNet = document.getElementById("volume-net");
  const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const compact = value => value < 1000 ? "$" + value : "$" + Number((value / 1000).toFixed(2)) + "K";
  const realV = document.createElement("span");
  realV.setAttribute("data-apfx-real-v", "");
  const amount = document.createElement("b");
  realV.append("Real V: ", amount);
  volumeSwitch.addEventListener("click", () => {
    realV.hidden = !realV.hidden;
    volumeSwitch.setAttribute("aria-checked", String(!realV.hidden));
  });
  locateVolume.addEventListener("click", () => {
    ready();
    meterCard.row.focus({ preventScroll: true });
    meterCard.row.scrollIntoView({ block: "nearest" });
  });
  for (const style of PulseSettings.meterStyles) {
    const option = document.createElement("button");
    option.type = "button";
    option.textContent = style[0].toUpperCase() + style.slice(1);
    option.dataset.style = style;
    option.setAttribute("aria-pressed", String(style === meterOptions.devStyle));
    option.onclick = () => {
      meterOptions.devStyle = style;
      for (const item of modes.children) item.setAttribute("aria-pressed", String(item === option));
      drawPositions();
    };
    modes.append(option);
  }

  // One simulated tracked launch. Its two initial buys count toward V, as
  // does every subsequent sale. Assume a constant execution price for the
  // sample. Changing meter style never doubles a trade or rewinds volume.
  function drawVolume({ value, sides }) {
    const { opening, seed, elapsed } = meterCard;
    const devBuy = Math.round(opening * .175), sideBuy = Math.round(opening * .125);
    const dev = devBuy + Math.round(devBuy * (100 - value) / 100);
    const linked = sideBuy + Math.round(sideBuy * (100 - sides) / 100);
    const otherTrades = Math.floor(elapsed / 1000) * (85 + seed % 5 * 25);
    const total = opening + otherTrades + dev - devBuy + linked - sideBuy;
    const net = total - dev - linked;
    meterCard.volume.textContent = compact(total);
    amount.textContent = compact(net);
    volumeTotal.textContent = dollars.format(total);
    volumeDeployer.textContent = dollars.format(dev);
    volumeSides.textContent = dollars.format(linked);
    volumeNet.textContent = dollars.format(net);
  }

  // Render the same two independent lanes and sold states as the extension.
  // Keep a single test pair in view, away from the currently selected badge.
  function drawPositions(reset = false) {
    if (reset || !cards.includes(meterCard) || selected === meterCard) {
      if (meterCard) {
        PulseDevMeter.destroy(meterCard.position);
        meterCard.position.row.remove();
      }
      meterCard = cards.find(c => c !== selected && c !== meterCard) || cards.find(c => c !== selected);
      const box = document.createElement("span");
      box.className = "positions";
      box.setAttribute("aria-hidden", "true");
      meterCard.row.append(box, realV);
      meterCard.position = { row: box };
      volumeThumb.src = meterCard.row.querySelector(".thumb img").src;
      volumeTicker.textContent = meterCard.token[0].toUpperCase();
      locateVolume.setAttribute("aria-label", "Find " + volumeTicker.textContent + " in the feed");
      // A card selected for an alert temporarily yields its meters. Resume
      // its own sample when it comes back, unless the ten seconds ran out.
      if (meterCard.elapsed >= PulseDevMeter.testMs) meterCard.elapsed = 0;
    }
    const sample = PulseDevMeter.sample(meterCard.elapsed);
    PulseDevMeter.render(meterCard.position, sample, meterOptions, true);
    drawVolume(sample);
  }

  function mark(card, kind, flip = false) {
    const { badge, row, token, quote } = card;
    card.kind = kind;
    badge.dataset.apfxMark = kind;
    const pair = kind === "vamp" ? [{ symbol: "SOL" }, { symbol: quote }] : null;
    badge.toggleAttribute("data-apfx-pair", !!pair);
    PulseQuotes.render(badge.lastElementChild, "sol", pair);
    const text = (pair ? "Vamped" : PulseSettings.cardText("en", kind)) + (pair ? " · SOL → " + quote : "");
    row.querySelector(".thumb").title = text;
    row.setAttribute("aria-label", "Try alert on " + token[0].toUpperCase() + ", " + text);
    if (!flip || reduced.matches || badge.hasAttribute("data-apfx-flip")) return;
    const front = document.createElement("i");
    front.setAttribute("data-apfx-front", "");
    badge.firstElementChild.after(front);
    badge.setAttribute("data-apfx-flip", "");
    function finish(event) {
      if (event.animationName !== "apfx-coin-turn") return;
      badge.removeEventListener("animationend", finish);
      badge.removeEventListener("animationcancel", finish);
      badge.removeAttribute("data-apfx-flip");
      front.remove();
    }
    badge.addEventListener("animationend", finish);
    badge.addEventListener("animationcancel", finish);
  }
  function price(card) {
    const { age, seed, base } = card;
    card.time.textContent = age < 60 ? age + "s" : Math.floor(age / 60) + "m";
    const cap = base * (1 + .075 * Math.sin(age * .52 + seed * 5) + .014 * Math.cos(age * 1.4));
    card.cap.textContent = "$" + cap.toFixed(cap >= 10 ? 1 : 2) + "K";
    card.bar.style.transform = "scaleX(" + Math.min(1, cap / 23) + ")";
  }
  function launch(id, age, base, repeat, initialVolume) {
    const parent = repeat && cards[0];
    if (parent) mark(parent, "original", !initialVolume);
    const token = parent ? parent.token : assets[id];
    const [ticker, name, mint] = token;
    const seed = ++serial;
    const row = document.createElement("button");
    row.type = "button";
    row.className = "token";
    const count = 13 + seed * 43 % 216;
    const percent = 2 + seed * 7 % 26;
    const opening = initialVolume || Math.round(base * (.21 + seed * .097 % 1.34) * 100) * 10;
    // Only local asset names, fixed captions and generated numbers enter this template.
    row.innerHTML = `
      <span class="thumb">
        <img width="58" height="58" src="demo/${ticker}.svg" alt="">
        <span data-apfx-mark aria-hidden="true"><i></i><span></span></span>
        <i class="launchpad"></i>
        <span class="bond"><i></i></span>
        <span class="mint">${parent ? "5Xg…pump" : mint}</span>
      </span>
      <span class="pair">
        <span class="headline"><b>${ticker.toUpperCase()}</b><span class="token-name">${name}</span>${icon("copy")}<em>${seed % 2 ? "1.25" : "1.9"}%</em></span>
        <span class="social"><strong></strong><i>${icon("leaf")}</i>${icon("link")}${icon("web")}
          <span>${icon("holder")}${count}</span><span class="rank">${icon("crown")}${seed % 24 + 3}/${count * 7}</span>
          <span class="views">${icon("eye")}${13 + seed * 5 % 94}</span>
        </span>
        <span class="audit"><span class="${percent >= 20 ? "warn" : ""}">${icon("chef")}${percent}%</span>
          <span>${seed % 8 + 1}mo</span><span class="minted">${icon("spark")}${seed % 12}%</span></span>
      </span>
      <span class="market"><span>V <strong>${compact(opening)}</strong></span> MC <b></b></span>
      <span class="quick" aria-hidden="true">${icon("zap")} 1 SOL</span>
`;
    const card = { token, seed, row, age, base, opening, elapsed: 0, volume: row.querySelector(".market strong"),
      quote: parent ? seed % 2 ? "USDC" : "WBTC" : "SOL",
      badge: row.querySelector("[data-apfx-mark]"), time: row.querySelector(".social strong"),
      bar: row.querySelector(".bond i"), cap: row.querySelector(".market b") };
    row.querySelector(".launchpad").append(PulseKolIcons.create("pump"));
    price(card);
    mark(card, parent ? "vamp" : "new");
    row.addEventListener("click", () => { selected = card; onTrade(); });
    cards.unshift(card);
    root.prepend(row);
    if (initialVolume) return;
    const last = cards.pop().row;
    if (reduced.matches) last.remove();
    else {
      last.classList.add("leaving");
      last.inert = true;
      const motion = { duration: 330, easing: "cubic-bezier(.2,.8,.25,1)" };
      for (const item of cards) item.row.animate([{ transform: "translateY(-100%)" }, { transform: "none" }], motion);
      const exit = last.animate([{ transform: "none" }, { transform: "translateY(100%)" }], motion);
      exit.onfinish = exit.oncancel = () => last.remove();
    }
  }

  function tick() {
    meterCard.elapsed += 500;
    drawPositions(meterCard.elapsed >= PulseDevMeter.testMs);
    if (++ticks % 2 || rows.querySelector(".token:focus-visible")) return;
    for (const card of cards) { card.age++; price(card); }
    if (awaitingPreview || --countdown > 0) return;
    countdown = 4;
    const repeat = step % 3 === 0;
    launch(repeat ? 0 : nextAsset++ % assets.length, 0, 2.2 + step * 1.47 % 5, repeat);
    const candidates = cards.filter(c => c !== meterCard);
    selected = candidates[[0, 1, 0, 2, 1, 0][step++ % 6]];
    if (!pinned) trader = (trader + 1) % 3;
    onTrade(step % 2 ? "sell" : "buy");
  }
  function sync() {
    clearInterval(timer);
    if (!paused && !document.hidden && inView) timer = setInterval(tick, 500);
    else stopAudio();
    const label = paused ? "Resume feed" : "Pause feed";
    pause.setAttribute("aria-label", label);
    pause.title = label;
    pause.querySelector("use").setAttribute("href", paused ? "#resume-icon" : "#pause-icon");
    status.textContent = paused ? "Paused" : "Simulated trades";
    status.parentElement.classList.toggle("paused", paused);
  }

  // Every group of three launches includes a complete original and copy.
  for (const seed of [[0,21,7.92,false,2400], [0,13,3.34,true,1300], [1,7,6.86,false,8000], [2,2,2.34,false,1400]]) {
    launch(...seed);
  }
  selected = cards[0];
  drawPositions();
  pause.addEventListener("click", () => { paused = !paused; sync(); });
  reduced.addEventListener("change", () => { paused = reduced.matches; sync(); });
  document.addEventListener("visibilitychange", sync);
  new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; sync(); }).observe(rows);
  sync();

  function ready(minimumTicks = 7) {
    awaitingPreview = false;
    countdown = Math.max(countdown, minimumTicks);
  }
  return {
    ready,
    hold() { awaitingPreview = true; },
    choose(i, lock = true) { trader = i; pinned = lock; },
    showRepeat() {
      const original = cards.find(c => c.kind === "original" && cards.some(v => v.token === c.token && v.kind === "vamp"));
      if (!original) return;
      const repeat = cards.find(c => c.kind === "vamp" && c.token === original.token);
      ready(7);
      mark(original, "original", true);
      return { row: original.row, ticker: original.token[0].toUpperCase(), quote: repeat.quote };
    },
    select(manual, replay) {
      awaitingPreview = manual;
      if (replay && !pinned) trader = (trader + 1) % 3;
      drawPositions();
      for (const card of cards) card.row.setAttribute("aria-pressed", String(card === selected));
      return { profile: trader, amount: [1.25, 2.4, 0.8][trader],
        row: selected.row, ticker: selected.token[0].toUpperCase() };
    }
  };
}
