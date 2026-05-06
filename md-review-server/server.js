const express = require("express");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const { marked } = require("marked");

const app = express();
const PORT = process.env.PORT || 3030;

const ROADMAP_ROOT = path.resolve(__dirname, "..", "tlroadmap");
const RATINGS_FILE = path.resolve(__dirname, "data", "ratings.json");
const TREE_FILTER_FILE = path.resolve(__dirname, "data", "tree-filter.json");
const DEFAULT_TREE_FILTER = {
  excludedDirectories: [".template"],
  excludedFiles: ["index.md"],
  excludedRelativePaths: [],
  excludeTitleOnlyNamingFiles: true
};

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

async function ensureRatingsFile() {
  await fsp.mkdir(path.dirname(RATINGS_FILE), { recursive: true });

  if (!fs.existsSync(RATINGS_FILE)) {
    await fsp.writeFile(RATINGS_FILE, "{}\n", "utf8");
  }
}

async function ensureTreeFilterFile() {
  await fsp.mkdir(path.dirname(TREE_FILTER_FILE), { recursive: true });

  if (!fs.existsSync(TREE_FILTER_FILE)) {
    await fsp.writeFile(TREE_FILTER_FILE, `${JSON.stringify(DEFAULT_TREE_FILTER, null, 2)}\n`, "utf8");
  }
}

async function readRatings() {
  await ensureRatingsFile();
  const raw = await fsp.readFile(RATINGS_FILE, "utf8");

  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
}

async function writeRatings(ratings) {
  await ensureRatingsFile();
  await fsp.writeFile(RATINGS_FILE, `${JSON.stringify(ratings, null, 2)}\n`, "utf8");
}

function toPosixPath(filePath) {
  return filePath.split(path.sep).join("/");
}

function extractFrontmatterTitle(markdownSource) {
  const frontmatterMatch = markdownSource.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/);
  if (!frontmatterMatch) {
    return null;
  }

  const titleLine = frontmatterMatch[1].match(/^title:\s*(.+)$/m);
  if (!titleLine) {
    return null;
  }

  return titleLine[1].trim().replace(/^['"]|['"]$/g, "");
}

function stripFrontmatter(markdownSource) {
  return markdownSource.replace(/^---\s*\n[\s\S]*?\n---\s*(?:\n|$)/, "");
}

function isTitleOnlyMarkdown(markdownSource) {
  const hasTitle = Boolean(extractFrontmatterTitle(markdownSource));
  if (!hasTitle) {
    return false;
  }

  const contentWithoutFrontmatter = stripFrontmatter(markdownSource);
  return contentWithoutFrontmatter.trim() === "";
}

function extractFirstHeading(markdownSource) {
  const contentWithoutFrontmatter = stripFrontmatter(markdownSource);
  const headingMatch = contentWithoutFrontmatter.match(/^\s{0,3}#{1,6}\s+(.+?)\s*$/m);

  if (!headingMatch) {
    return null;
  }

  return headingMatch[1].trim();
}

async function readDirectoryTitle(currentDir) {
  const ruPath = path.join(currentDir, "ru.md");

  try {
    const source = await fsp.readFile(ruPath, "utf8");
    return extractFrontmatterTitle(source);
  } catch {
    return null;
  }
}

async function readTreeFilter() {
  await ensureTreeFilterFile();
  const raw = await fsp.readFile(TREE_FILTER_FILE, "utf8");

  let parsed = {};
  try {
    parsed = JSON.parse(raw || "{}");
  } catch {
    parsed = {};
  }

  return {
    excludedDirectories: Array.isArray(parsed.excludedDirectories)
      ? parsed.excludedDirectories.map(String)
      : DEFAULT_TREE_FILTER.excludedDirectories,
    excludedFiles: Array.isArray(parsed.excludedFiles)
      ? parsed.excludedFiles.map(String)
      : DEFAULT_TREE_FILTER.excludedFiles,
    excludedRelativePaths: Array.isArray(parsed.excludedRelativePaths)
      ? parsed.excludedRelativePaths.map((item) => toPosixPath(String(item)))
      : DEFAULT_TREE_FILTER.excludedRelativePaths,
    excludeTitleOnlyNamingFiles:
      typeof parsed.excludeTitleOnlyNamingFiles === "boolean"
        ? parsed.excludeTitleOnlyNamingFiles
        : DEFAULT_TREE_FILTER.excludeTitleOnlyNamingFiles
  };
}

function shouldExcludeByRelativePath(relativePath, excludedRelativePaths) {
  return excludedRelativePaths.includes(relativePath);
}

async function buildTree(currentDir, treeFilter, rootDir = currentDir) {
  const entries = await fsp.readdir(currentDir, { withFileTypes: true });
  const currentDirRelative = toPosixPath(path.relative(rootDir, currentDir));
  const directories = entries
    .filter((entry) => {
      if (!entry.isDirectory()) {
        return false;
      }

      if (treeFilter.excludedDirectories.includes(entry.name)) {
        return false;
      }

      const relativePath = toPosixPath(path.join(currentDirRelative, entry.name));
      if (shouldExcludeByRelativePath(relativePath, treeFilter.excludedRelativePaths)) {
        return false;
      }

      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const markdownFiles = entries
    .filter((entry) => {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) {
        return false;
      }

      if (treeFilter.excludedFiles.includes(entry.name)) {
        return false;
      }

      const relativePath = toPosixPath(path.join(currentDirRelative, entry.name));
      if (shouldExcludeByRelativePath(relativePath, treeFilter.excludedRelativePaths)) {
        return false;
      }

      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));

  const children = [];

  for (const dirEntry of directories) {
    const dirPath = path.join(currentDir, dirEntry.name);
    const subtree = await buildTree(dirPath, treeFilter, rootDir);

    if (subtree.children.length > 0) {
      children.push(subtree);
    }
  }

  for (const fileEntry of markdownFiles) {
    const absolutePath = path.join(currentDir, fileEntry.name);
    const relativePath = toPosixPath(path.relative(rootDir, absolutePath));
    const source = await fsp.readFile(absolutePath, "utf8");

    const isNamingFile = fileEntry.name === "ru.md" && isTitleOnlyMarkdown(source);
    if (treeFilter.excludeTitleOnlyNamingFiles && isNamingFile) {
      continue;
    }

    const fileTitle = extractFirstHeading(source) || extractFrontmatterTitle(source);
    const fallbackTitle = fileEntry.name.replace(/\.md$/i, "");

    children.push({
      type: "file",
      name: fileEntry.name,
      label: fileTitle || fallbackTitle,
      path: relativePath
    });
  }

  const directoryTitle = await readDirectoryTitle(currentDir);

  return {
    type: "directory",
    name: path.basename(currentDir),
    label: directoryTitle || path.basename(currentDir),
    children
  };
}

function resolveRequestedFile(relPath) {
  if (!relPath || typeof relPath !== "string") {
    throw new Error("Parameter 'path' is required.");
  }

  const decodedPath = decodeURIComponent(relPath);

  if (!decodedPath.toLowerCase().endsWith(".md")) {
    throw new Error("Only markdown files are allowed.");
  }

  const normalizedPath = path.normalize(decodedPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const absolutePath = path.resolve(ROADMAP_ROOT, normalizedPath);
  const relative = path.relative(ROADMAP_ROOT, absolutePath);

  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Path traversal is forbidden.");
  }

  return {
    absolutePath,
    relativePath: toPosixPath(relative)
  };
}

app.get("/api/tree", async (req, res) => {
  try {
    const treeFilter = await readTreeFilter();
    const tree = await buildTree(ROADMAP_ROOT, treeFilter);
    res.json(tree);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/ratings", async (req, res) => {
  try {
    const ratings = await readRatings();
    res.json(ratings);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/ratings", async (req, res) => {
  try {
    const { filePath, rating } = req.body || {};

    if (typeof filePath !== "string") {
      return res.status(400).json({ error: "Field 'filePath' is required." });
    }

    if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
      return res.status(400).json({ error: "Field 'rating' must be null or integer from 1 to 5." });
    }

    const { relativePath } = resolveRequestedFile(filePath);
    const ratings = await readRatings();

    if (rating === null) {
      delete ratings[relativePath];
    } else {
      ratings[relativePath] = rating;
    }

    await writeRatings(ratings);
    res.json({ ok: true, ratings });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get("/view", async (req, res) => {
  try {
    const { absolutePath, relativePath } = resolveRequestedFile(req.query.path);
    const source = await fsp.readFile(absolutePath, "utf8");
    const html = marked.parse(source);

    res.send(`<!doctype html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${relativePath}</title>
    <link rel="icon" type="image/png" href="/favicon.png" />
    <style>
      body {
        max-width: 920px;
        margin: 0 auto;
        padding: 24px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        line-height: 1.6;
      }
      pre {
        background: #f4f4f4;
        padding: 12px;
        border-radius: 8px;
        overflow-x: auto;
      }
      code {
        background: #f4f4f4;
        padding: 2px 4px;
        border-radius: 4px;
      }
      blockquote {
        border-left: 4px solid #ddd;
        margin: 0;
        padding-left: 12px;
        color: #555;
      }
      table {
        border-collapse: collapse;
      }
      th, td {
        border: 1px solid #ddd;
        padding: 8px;
      }
      img {
        max-width: 100%;
      }
      .meta {
        color: #666;
        font-size: 14px;
        margin-bottom: 16px;
      }
    </style>
  </head>
  <body>
    <div class="meta">Файл: ${relativePath}</div>
    ${html}
  </body>
</html>`);
  } catch (error) {
    res.status(400).send(`<h1>Ошибка</h1><p>${error.message}</p>`);
  }
});

app.listen(PORT, async () => {
  await ensureRatingsFile();
  await ensureTreeFilterFile();
  console.log(`md-review-server started: http://localhost:${PORT}`);
});
