"use strict";

// Nothing here connects to a tracker. Only public labels and portrait positions
// are available to this offline demo, including when opened from a local file.
function createDemoDirectory(onPick) {
  const people = PulseKolIcons.people;
  const favorites = PulseKolIcons.examples.slice(0, 3);
  const kols = [...favorites, ...people.filter(person => !favorites.includes(person))];
  const counts = new Map();
  for (const { name } of kols) {
    const key = name.toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const deployers = PulseDemoCatalog.deployers.flatMap(([name, ...sides]) => [
    { name, deployer: true, emoji: "🛠️" },
    ...sides.map(side => ({ name: side, parent: name, emoji: "🔹" }))
  ]);
  const directory = document.getElementById("directory");
  const input = document.getElementById("wallet-search");
  const count = document.getElementById("wallet-count");
  const groups = [
    { id: "devs", label: "Lurk Deployers", entries: deployers, open: true },
    { id: "kols", label: "Lurk KOLs", entries: kols, open: true },
    { id: "personal", label: "My watchlist", entries: [favorites[0]], open: false }
  ];
  const icon = name => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS(svg.namespaceURI, "use");
    use.setAttribute("href", "#" + name);
    svg.setAttribute("aria-hidden", "true");
    svg.append(use);
    return svg;
  };
  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    if (tag === "button") node.type = "button";
    return node;
  };
  function face(person, personal = false) {
    const image = make("i", "profile-pic");
    if (person.position) PulseKolIcons.preview(image, person, !personal);
    else {
      image.classList.add(person.deployer ? "dev-pic" : "side-pic");
      image.append(icon(person.deployer ? "code" : "branch"));
    }
    return image;
  }
  function row(person, group) {
    const button = make("button", "wallet-line");
    const duplicate = person.position && counts.get(person.name.toLowerCase()) > 1;
    const detail = duplicate ? person.platform + " · #" + person.position : "";
    button.title = "Try an alert from " + person.name + (detail ? " · " + detail : "");
    button.setAttribute("aria-label", button.title);
    button.append(face(person, group.id === "personal"), make("span", "person-name", person.name));
    if (person.parent) {
      button.classList.add("is-side");
      button.append(make("span", "type-tag", "Side"));
    } else if (person.deployer) {
      button.append(make("span", "type-tag", "Deployer"));
    } else if (detail) {
      button.append(make("span", "type-tag profile-id", detail));
    } else if (person === favorites[0] && group.id === "kols") {
      button.append(make("span", "match", "Already in Personal"));
    }
    button.append(icon("resume-icon"));
    button.addEventListener("click", () => onPick(person));
    return button;
  }
  function contents(group) {
    const { items, matches, toggle, all, searching } = group;
    items.replaceChildren();
    items.hidden = !group.expanded;
    toggle.setAttribute("aria-expanded", String(group.expanded));
    if (items.hidden) return;
    const full = all || searching;
    const showMore = matches.length > 3 && !searching;
    const list = make("div", "people");
    for (const person of full ? matches : matches.slice(0, 3)) list.append(row(person, group));
    items.append(list);
    if (showMore) {
      const more = make("button", "more-wallets", all ? "Show fewer" : "Show all " + matches.length);
      more.append(icon("down"));
      more.setAttribute("aria-expanded", String(all));
      more.addEventListener("click", () => {
        group.all = !group.all;
        contents(group);
        group.items.querySelector(".more-wallets")?.focus({ preventScroll: true });
      });
      items.append(more);
    }
  }
  for (const group of groups) {
    const section = group.section = make("div", "wallet-group");
    const toggle = group.toggle = make("button", "folder " + group.id);
    const items = group.items = make("div", "entries");
    items.id = "demo-" + group.id;
    toggle.setAttribute("aria-controls", items.id);
    group.total = make("span", "group-total");
    toggle.append(icon("folder"), group.label, group.total, icon("down"));
    toggle.addEventListener("click", () => {
      group.expanded = !group.expanded;
      if (!group.searching) group.open = group.expanded;
      contents(group);
    });
    section.append(toggle, items);
    directory.append(section);
  }
  const empty = make("p", "empty-list", "No wallet matches that name.");
  const clear = make("button", "clear-search", "Clear search");
  clear.addEventListener("click", () => { input.value = ""; filter(); input.focus(); });
  empty.append(clear);
  directory.append(empty);
  function filter() {
    const query = input.value.trim().toLowerCase();
    let found = 0;
    for (const group of groups) {
      const personal = group.id === "personal";
      group.searching = !!query;
      group.matches = !query ? group.entries : personal ? [] : group.entries.filter(person =>
        person.name.toLowerCase().includes(query) || person.parent?.toLowerCase().includes(query));
      // Keep side wallets next to their parent. For KOLs prefer an exact
      // name over another trader whose name contains the same text.
      if (query && group.id === "kols") {
        const rank = ({ name }) => {
          const key = name.toLowerCase();
          return key === query ? 0 : key.startsWith(query) ? 1 : 2;
        };
        group.matches.sort((a, b) => rank(a) - rank(b));
      }
      group.section.hidden = !group.matches.length;
      group.expanded = group.searching ? !group.section.hidden : group.open;
      group.total.textContent = personal ? "Example" : group.matches.length;
      if (!personal) found += group.matches.length;
      contents(group);
    }
    count.textContent = !query ? "Select a wallet to try an alert" :
      found + (found === 1 ? " match" : " matches");
    empty.hidden = found > 0;
  }
  input.addEventListener("input", filter);
  input.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing) return;
    const matches = directory.querySelectorAll(".wallet-line");
    if (matches.length === 1) matches[0].click();
  });
  filter();
  return { face, favorites, devs: ["bwam", "mario", "kaeden"].map(name =>
    deployers.find(entry => entry.name === name)) };
}
