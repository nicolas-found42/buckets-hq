// The warehouse supplies [person ID, display name, first season] in browsing order.
const fold = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export function playerIndex({ players, aliases }) {
  const nicknames = new Map();
  for (const [alias, name] of Object.entries(aliases)) {
    const key = fold(name);
    if (!nicknames.has(key)) nicknames.set(key, []);
    nicknames.get(key).push(fold(alias));
  }
  const rows = players || [...new Set(Object.values(aliases))].map(name => [null, name]);
  const seen = new Map();
  const entries = rows.map(([id, name, year]) => {
    const key = fold(name);
    const words = name.split(/\s+/).map(fold);
    const item = { id, name, year, key, words, aliases: nicknames.get(key) || [] };
    const label = key + ':' + year;
    const other = seen.get(label);
    if (other) other.duplicate = item.duplicate = true;
    else seen.set(label, item);
    return item;
  });
  return text => {
    const q = fold(text);
    if (!q) return text.trim() ? [] : entries;
    const exact = [], prefix = [], partial = [];
    for (const p of entries) {
      if (p.key === q || p.aliases.includes(q)) exact.push(p);
      else if (p.key.startsWith(q) || p.words.some(w => w.startsWith(q)) || p.aliases.some(a => a.startsWith(q))) prefix.push(p);
      else if (p.words.some(w => w.includes(q))) partial.push(p);
    }
    return exact.concat(prefix, partial);
  };
}

export function wirePlayerPicker(form, directory, lookup) {
  const input = form.elements.namedItem('name'), arrow = form.querySelector('.player-arrow');
  const popup = form.querySelector('.player-popup'), list = form.querySelector('[role=listbox]');
  const status = form.querySelector('[role=status]');
  let search, selected, active = -1, results = [], browse = false, limited = false;
  function highlight(index) {
    list.children[active]?.setAttribute('aria-selected', 'false');
    active = index;
    const item = list.children[index];
    if (!item) return input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-activedescendant', item.id);
    item.setAttribute('aria-selected', 'true');
    item.scrollIntoView({ block: 'nearest' });
  }
  function close() {
    highlight(-1);
    popup.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  }
  // Append only what the user browses, even for the unfiltered directory.
  function append() {
    const start = list.childElementCount;
    for (const p of results.slice(start, start + 40)) {
      const row = document.createElement('div'), detail = document.createElement('small');
      const i = list.childElementCount;
      row.id = 'player-option-' + i;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-posinset', i + 1);
      row.setAttribute('aria-setsize', results.length);
      row.setAttribute('aria-selected', 'false');
      const debut = p.year && 'Debut ' + p.year + '–' + String(p.year + 1).slice(-2);
      const identity = p.id != null && (!debut || p.duplicate) && 'ID ' + p.id;
      detail.textContent = [debut, identity].filter(Boolean).join(' · ');
      row.append(p.name, detail);
      row.onclick = () => submit(p);
      list.append(row);
    }
  }
  function open(all = false) {
    if (arrow.hidden) return;
    browse = all;
    highlight(-1);
    popup.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    list.replaceChildren();
    results = search ? search(all ? '' : input.value) : [];
    if (!search) status.textContent = 'Loading players…';
    else if (limited) status.textContent = 'Limited suggestions. You can still enter a full name.';
    else status.textContent = results.length ? '' : 'No matches. Try a full name or nickname.';
    append();
    list.scrollTop = 0;
  }
  function submit(player) {
    if (player) {
      selected = player;
      input.value = player.name;
    }
    close();
    lookup(input.value.trim(), selected?.id);
  }
  input.oninput = () => { selected = null; open(); };
  input.onclick = () => { if (popup.hidden) open(); };
  input.onblur = close;
  arrow.onmousedown = list.onmousedown = e => e.preventDefault();
  arrow.onclick = () => {
    input.focus();
    if (!popup.hidden) return close();
    input.select();
    open(true);
  };
  list.onscroll = () => {
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 60) append();
  };
  input.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Escape' && !popup.hidden) {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (popup.hidden) open();
      if (!results.length) return;
      const next = Math.max(0, Math.min(results.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
      if (next >= list.childElementCount) append();
      highlight(next);
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      submit(results[active]);
    }
  };
  form.onsubmit = e => { e.preventDefault(); submit(); };
  directory.then(data => {
    if (!form.isConnected) return;
    limited = !data.players;
    search = playerIndex(data);
    if (!popup.hidden) open(browse);
  }).catch(() => {
    close();
    arrow.hidden = true;
    input.removeAttribute('role');
    input.removeAttribute('aria-expanded');
    input.removeAttribute('aria-controls');
    input.removeAttribute('aria-autocomplete');
  });
}
