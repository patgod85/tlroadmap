const appRoot = document.getElementById("app");

const ratingClassMap = {
  1: "rating-1",
  2: "rating-2",
  3: "rating-3",
  4: "rating-4",
  5: "rating-5"
};
const ratingBuckets = [0, 1, 2, 3, 4, 5];

let ratings = {};
let treeContainer = null;
const collapsedDirectories = new Set();

function getDirectoryId(nodePath) {
  return nodePath || "__root__";
}

function loadCollapsedState() {
  try {
    const raw = localStorage.getItem("collapsedDirectories");
    const items = JSON.parse(raw || "[]");

    if (Array.isArray(items)) {
      items.forEach((item) => collapsedDirectories.add(String(item)));
    }
  } catch {
    collapsedDirectories.clear();
  }
}

function persistCollapsedState() {
  localStorage.setItem("collapsedDirectories", JSON.stringify([...collapsedDirectories]));
}

function createEmptyStats() {
  return {
    total: 0,
    counts: {
      0: 0,
      1: 0,
      2: 0,
      3: 0,
      4: 0,
      5: 0
    }
  };
}

function mergeStats(target, source) {
  target.total += source.total;
  ratingBuckets.forEach((bucket) => {
    target.counts[bucket] += source.counts[bucket];
  });
}

function buildFolderProgressScale(stats) {
  const scale = document.createElement("div");
  scale.className = "folder-progress-scale";
  scale.title = ratingBuckets
    .map((bucket) => `${bucket === 0 ? "Не оценено" : `Оценка ${bucket}`}: ${stats.counts[bucket]}`)
    .join(" | ");

  ratingBuckets.forEach((bucket) => {
    const value = stats.counts[bucket];
    if (value === 0) {
      return;
    }

    const segment = document.createElement("span");
    segment.className = `folder-progress-segment folder-progress-${bucket}`;
    segment.style.flexGrow = String(value);
    scale.appendChild(segment);
  });

  return scale;
}

function applyDirectoryProgress(row, stats) {
  const existingScale = row.querySelector(".folder-progress-scale");
  if (existingScale) {
    existingScale.remove();
  }

  row.classList.remove(
    "folder-solid-0",
    "folder-solid-1",
    "folder-solid-2",
    "folder-solid-3",
    "folder-solid-4",
    "folder-solid-5"
  );

  if (stats.total === 0) {
    return;
  }

  const presentBuckets = ratingBuckets.filter((bucket) => stats.counts[bucket] > 0);
  if (presentBuckets.length === 1) {
    row.classList.add(`folder-solid-${presentBuckets[0]}`);
    return;
  }

  row.appendChild(buildFolderProgressScale(stats));
}

function computeStatsFromDirectoryList(listElement) {
  const directoryStats = createEmptyStats();
  const childItems = Array.from(listElement.children).filter((el) => el.tagName === "LI");

  childItems.forEach((item) => {
    const fileRow = item.querySelector(":scope > .file-row");
    if (fileRow) {
      const filePath = fileRow.dataset.filePath;
      directoryStats.total += 1;
      directoryStats.counts[ratings[filePath] || 0] += 1;
      return;
    }

    const nestedBranch = item.querySelector(":scope > .directory-branch");
    const directoryRow = item.querySelector(":scope > .directory-row");
    if (!nestedBranch || !directoryRow) {
      return;
    }

    const childStats = computeStatsFromDirectoryList(nestedBranch);
    applyDirectoryProgress(directoryRow, childStats);
    mergeStats(directoryStats, childStats);
  });

  return directoryStats;
}

function refreshDirectoryProgress() {
  if (!treeContainer) {
    return;
  }

  const rootList = treeContainer.querySelector("ul");
  if (!rootList) {
    return;
  }

  computeStatsFromDirectoryList(rootList);
}

function createRatingSelect(filePath, initialValue, rowElement) {
  const select = document.createElement("select");
  select.className = "rating-select";

  const emptyOption = document.createElement("option");
  emptyOption.value = "";
  emptyOption.textContent = "Оценка";
  select.appendChild(emptyOption);

  for (let i = 1; i <= 5; i += 1) {
    const option = document.createElement("option");
    option.value = String(i);
    option.textContent = String(i);
    select.appendChild(option);
  }

  select.value = initialValue ? String(initialValue) : "";
  applyRowRatingClass(rowElement, initialValue);

  select.addEventListener("change", async () => {
    const nextValue = select.value ? Number(select.value) : null;
    const previousValue = ratings[filePath] ?? null;

    try {
      await saveRating(filePath, nextValue);

      if (nextValue === null) {
        delete ratings[filePath];
      } else {
        ratings[filePath] = nextValue;
      }

      applyRowRatingClass(rowElement, nextValue);
      refreshDirectoryProgress();
    } catch (error) {
      alert(`Не удалось сохранить оценку: ${error.message}`);
      select.value = previousValue ? String(previousValue) : "";
      applyRowRatingClass(rowElement, previousValue);
    }
  });

  return select;
}

function applyRowRatingClass(rowElement, rating) {
  rowElement.classList.remove("rating-1", "rating-2", "rating-3", "rating-4", "rating-5");

  const cssClass = ratingClassMap[rating];
  if (cssClass) {
    rowElement.classList.add(cssClass);
  }
}

function setDirectoryCollapsed(listElement, toggleButton, collapsed) {
  listElement.classList.toggle("is-collapsed", collapsed);
  toggleButton.textContent = collapsed ? "▸" : "▾";
}

function renderNode(node, parentElement, nodePath = "") {
  if (node.type === "directory") {
    const directoryStats = createEmptyStats();
    const li = document.createElement("li");
    const currentPath = getDirectoryId(nodePath);
    li.dataset.dirId = currentPath;

    const row = document.createElement("div");
    row.className = "directory-row";

    const toggleButton = document.createElement("button");
    toggleButton.type = "button";
    toggleButton.className = "directory-toggle";

    const title = document.createElement("span");
    title.className = "directory-title";
    title.textContent = `📁 ${node.label || node.name}`;

    row.append(toggleButton, title);
    li.appendChild(row);

    if (node.children && node.children.length > 0) {
      const nested = document.createElement("ul");
      nested.classList.add("directory-branch");

      for (const childNode of node.children) {
        const childPath = childNode.type === "directory"
          ? `${nodePath}/${childNode.name}`.replace(/^\/+/, "")
          : nodePath;
        const childStats = renderNode(childNode, nested, childPath);
        mergeStats(directoryStats, childStats);
      }

      const collapsed = collapsedDirectories.has(currentPath);
      setDirectoryCollapsed(nested, toggleButton, collapsed);

      toggleButton.addEventListener("click", () => {
        const nextCollapsed = !nested.classList.contains("is-collapsed");
        setDirectoryCollapsed(nested, toggleButton, nextCollapsed);

        if (nextCollapsed) {
          collapsedDirectories.add(currentPath);
        } else {
          collapsedDirectories.delete(currentPath);
        }

        persistCollapsedState();
      });

      li.appendChild(nested);
    } else {
      toggleButton.disabled = true;
      toggleButton.textContent = "•";
    }

    applyDirectoryProgress(row, directoryStats);
    parentElement.appendChild(li);
    return directoryStats;
  }

  const li = document.createElement("li");
  const row = document.createElement("div");
  row.className = "file-row";
  row.dataset.filePath = node.path;

  const link = document.createElement("a");
  link.className = "file-link";
  link.href = `/view?path=${encodeURIComponent(node.path)}`;
  link.target = "_blank";
  link.rel = "noreferrer noopener";
  link.textContent = `📄 ${node.label}`;
  row.appendChild(link);

  const select = createRatingSelect(node.path, ratings[node.path], row);
  row.appendChild(select);

  li.appendChild(row);
  parentElement.appendChild(li);
  const fileStats = createEmptyStats();
  fileStats.total = 1;
  fileStats.counts[ratings[node.path] || 0] = 1;
  return fileStats;
}

async function fetchJson(url, init) {
  const response = await fetch(url, init);
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error || "Request failed");
  }

  return payload;
}

async function saveRating(filePath, rating) {
  await fetchJson("/api/ratings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filePath, rating })
  });
}

async function load() {
  try {
    const [tree, loadedRatings] = await Promise.all([
      fetchJson("/api/tree"),
      fetchJson("/api/ratings")
    ]);

    ratings = loadedRatings;

    loadCollapsedState();

    treeContainer = document.createElement("div");
    treeContainer.className = "tree-container";

    const controls = document.createElement("div");
    controls.className = "tree-controls";

    const collapseAllButton = document.createElement("button");
    collapseAllButton.type = "button";
    collapseAllButton.className = "tree-control-button";
    collapseAllButton.textContent = "Свернуть все";

    const expandAllButton = document.createElement("button");
    expandAllButton.type = "button";
    expandAllButton.className = "tree-control-button";
    expandAllButton.textContent = "Развернуть все";

    controls.append(collapseAllButton, expandAllButton);

    const rootList = document.createElement("ul");
    renderNode(tree, rootList, "");

    collapseAllButton.addEventListener("click", () => {
      treeContainer.querySelectorAll(".directory-branch").forEach((branch) => {
        branch.classList.add("is-collapsed");
      });
      treeContainer.querySelectorAll(".directory-toggle").forEach((button) => {
        if (!button.disabled) {
          button.textContent = "▸";
        }
      });
      collapsedDirectories.clear();
      treeContainer.querySelectorAll(".directory-branch").forEach((branch) => {
        const parentDirectory = branch.parentElement;
        if (parentDirectory && parentDirectory.dataset && parentDirectory.dataset.dirId) {
          collapsedDirectories.add(parentDirectory.dataset.dirId);
        }
      });
      persistCollapsedState();
    });

    expandAllButton.addEventListener("click", () => {
      treeContainer.querySelectorAll(".directory-branch").forEach((branch) => {
        branch.classList.remove("is-collapsed");
      });
      treeContainer.querySelectorAll(".directory-toggle").forEach((button) => {
        if (!button.disabled) {
          button.textContent = "▾";
        }
      });
      collapsedDirectories.clear();
      persistCollapsedState();
    });

    appRoot.innerHTML = "";
    treeContainer.append(controls, rootList);
    appRoot.appendChild(treeContainer);
  } catch (error) {
    appRoot.innerHTML = `<p>Ошибка загрузки: ${error.message}</p>`;
  }
}

load();
