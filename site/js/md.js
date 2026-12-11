(function (root) {
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c]));
  }

  function inline(s) {
    let out = escapeHtml(s);
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/(^|[\s(])\*([^*]+)\*/g, "$1<em>$2</em>");
    return out;
  }

  function renderMarkdown(md) {
    const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
    const html = [];
    let list = null;
    let para = [];

    function closePara() {
      if (para.length) {
        html.push(`<p>${inline(para.join(" "))}</p>`);
        para = [];
      }
    }
    function closeList() {
      if (list) {
        html.push(list.type === "ol" ? `</ol>` : `</ul>`);
        list = null;
      }
    }

    for (const raw of lines) {
      const line = raw.trimEnd();
      const trimmed = line.trim();
      if (!trimmed) {
        closePara();
        closeList();
        continue;
      }
      if (trimmed.startsWith(">")) {
        closePara();
        closeList();
        html.push(`<blockquote><p>${inline(trimmed.replace(/^>\s?/, ""))}</p></blockquote>`);
        continue;
      }
      const heading = /^(#{2,3})\s+(.+)$/.exec(trimmed);
      if (heading) {
        closePara();
        closeList();
        const tag = heading[1].length === 2 ? "h2" : "h3";
        html.push(`<${tag}>${inline(heading[2])}</${tag}>`);
        continue;
      }
      const ul = /^[-*]\s+(.+)$/.exec(trimmed);
      const ol = /^\d+\.\s+(.+)$/.exec(trimmed);
      if (ul || ol) {
        closePara();
        const type = ul ? "ul" : "ol";
        if (!list || list.type !== type) {
          closeList();
          html.push(type === "ol" ? "<ol>" : "<ul>");
          list = { type };
        }
        html.push(`<li>${inline((ul || ol)[1])}</li>`);
        continue;
      }
      closeList();
      para.push(trimmed);
    }
    closePara();
    closeList();
    return html.join("\n");
  }

  root.MD = { renderMarkdown, escapeHtml };
})(window);
