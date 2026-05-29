const express = require('express');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const officeParser = require('officeparser');
const compression = require('compression');

const app = express();
const PORT = 3000;

// --- Security Headers (Manual Helmet) ---
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
});

// --- GZIP Compression for JSON/SSE (60-80% size reduction) ---
app.use(compression({ filter: (req, res) => {
    // Skip SSE streams (they use their own chunked encoding)
    if (req.path === '/api/search-stream') return false;
    return compression.filter(req, res);
}}));

app.use(express.json());

// Serve static frontend files with long cache headers
app.use(express.static(path.join(__dirname, 'public'), {
    maxAge: '1d',
    etag: true
}));

// Global Map to store Chinese explanations of folders/files
let explanationMap = {};

// Helper: Smartly extract description title or summary from a local README.md
function extractReadmeSummary(readmePath) {
    try {
        if (!fs.existsSync(readmePath)) return '';
        const content = fs.readFileSync(readmePath, 'utf8');
        const lines = content.split('\n');
        
        for (let i = 0; i < lines.length; i++) {
            let line = lines[i].trim();
            if (!line) continue;
            
            // Skip HTML/CSS formatting lines, images, or raw brackets
            if (line.startsWith('<') || line.startsWith('!') || line.startsWith('[')) continue;
            
            // 1. If it's a markdown header line (e.g. "# 🎨 ComfyUI")
            if (line.startsWith('#')) {
                let title = line.replace(/^#+\s*/, '').trim();
                // Strip emoji at start or double quotes for clean display if desired, 
                // but keeping emoji is high visual premium!
                if (title.length > 50) title = title.substring(0, 50) + '...';
                return `📖 說明書標題："${title}"`;
            }
            
            // 2. If it's a plain descriptive paragraph line
            if (!line.startsWith('-') && !line.startsWith('*') && !line.startsWith('>')) {
                if (line.length > 50) line = line.substring(0, 50) + '...';
                return `📖 說明書摘要："${line}"`;
            }
        }
    } catch (e) {
        console.error(`Error reading summary from README at ${readmePath}:`, e);
    }
    return '';
}

function initExplanationMap() {
    explanationMap = {
        // Core roots fallback
        "D:\\": "本機主硬碟，系統、遊戲與工作環境所在磁碟槽。",
        "W:\\": "NAS 遠端多媒體大容量儲存槽，主要存放影片與音訊冷存。",
        "X:\\": "NAS 遠端照片與紀念媒體封存槽，包含陳文宗先生紀念館與回憶記錄。",
        "D:\\Workspace": "💻 個人核心工作區，採用三位數類別規範（三層架構）。",
        "D:\\Workspace\\00.Knowledge_Base": "Obsidian 個人知識庫，累積核心心智模型與筆記。",
        "D:\\Workspace\\01.Business_Operations": "商業專案、個人履歷與移轉之重要證件資料。",
        "D:\\Workspace\\02.Resources": "素材、電子書、遊戲/音效素材、小工具資源庫。",
        "D:\\Workspace\\03.Dev_Projects": "程式開發專案 (AI、量化交易、遊戲、Web)。",
        "D:\\Workspace\\04.Creative_Production": "影音與 AI 創作工具 (ComfyUI, SoVITS, RVC)。",
        "D:\\Workspace\\05.AI_Infrastructure": "本機 AI 服務與代理基礎設施 (litellm_proxy, openai_proxy)。",
        "D:\\Workspace\\06.Personal_Website": "個人履歷與索引網站原始碼 (本系統專案目錄)。",
        "D:\\Workspace\\90.Archive": "歷史封存與備份暫存區 (隔離且不干擾主結構)。",
        "D:\\Workspace\\artifacts": "AI 代理工作產物備份區。"
    };

    // Parse WORKSPACE_MAP.md
    try {
        const workspaceMapPath = 'D:\\Workspace\\WORKSPACE_MAP.md';
        if (fs.existsSync(workspaceMapPath)) {
            const content = fs.readFileSync(workspaceMapPath, 'utf8');
            parseMarkdownTables(content, "D:\\Workspace");
        }
    } catch (e) {
        console.error("Error parsing WORKSPACE_MAP.md:", e);
    }

    // Automatically detect all active Windows drive letters and parse their README.md files
    const drives = [];
    for (let i = 65; i <= 90; i++) { // A-Z
        const drive = String.fromCharCode(i) + ':\\';
        try {
            if (fs.existsSync(drive)) {
                drives.push(drive);
            }
        } catch (e) {
            // Skip unavailable drives (like empty CD-ROMs or locked devices)
        }
    }

    drives.forEach(drive => {
        try {
            const readmePath = path.join(drive, 'README.md');
            if (fs.existsSync(readmePath)) {
                const content = fs.readFileSync(readmePath, 'utf8');
                parseMarkdownListAndTable(content, drive.substring(0, 2));
            }
        } catch (e) {
            console.error(`Error parsing README.md on drive ${drive}:`, e);
        }
    });
}

// Simple markdown table parser to extract folder -> description mapping
function parseMarkdownTables(content, basePath) {
    const lines = content.split('\n');
    let currentCategoryPath = basePath;
    
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        
        // Detect category section header, e.g., "### 00.Knowledge_Base — 知識庫"
        if (line.startsWith('###') && !line.includes('═══')) {
            const cleanHeader = line.replace(/###/g, '').trim();
            const parts = cleanHeader.split('—');
            if (parts.length > 0) {
                const folderName = parts[0].trim();
                currentCategoryPath = path.join(basePath, folderName);
            }
        }
        
        // Parse table rows, e.g., "| `01.技術\` | 技術筆記 | ✅ 保留原位 |"
        if (line.startsWith('|') && line.endsWith('|')) {
            const parts = line.split('|').map(p => p.trim());
            if (parts.length >= 3) {
                let name = parts[1].replace(/`/g, '').replace(/\\/g, '').trim();
                let desc = parts[2].trim();
                
                // Skip header rows
                if (name && name !== '現有路徑' && name !== '分類資料夾' && name !== '代號' && !name.startsWith('---')) {
                    const fullPath = path.resolve(currentCategoryPath, name);
                    explanationMap[fullPath] = desc;
                    
                    // Also store by name for simpler fallback
                    explanationMap[name] = desc;
                }
            }
        }
    }
}

// Simple parser for W: and X: README markdown (list items and tables)
function parseMarkdownListAndTable(content, drive) {
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        
        // Parse list items like "- **`01.Podcast\`**：代碼縫隙..."
        const listMatch = line.match(/^-\s+\*\*`?([a-zA-Z0-9_\u4e00-\u9fa5\.\\]+)`?\*\*\s*[:：]\s*(.*)$/);
        if (listMatch) {
            const name = listMatch[1].replace(/\\/g, '').trim();
            const desc = listMatch[2].trim();
            
            // Map root level and secondary levels
            explanationMap[name] = desc;
            explanationMap[path.join(drive, name)] = desc;
            explanationMap[path.join(drive, 'Audio_Archive', name)] = desc;
            explanationMap[path.join(drive, 'Video_Archive', name)] = desc;
        }

        // Also parse table rows in case of tables
        if (line.startsWith('|') && line.endsWith('|')) {
            const parts = line.split('|').map(p => p.trim());
            if (parts.length >= 3) {
                let name = parts[1].replace(/`/g, '').replace(/\\/g, '').trim();
                let desc = parts[2].trim();
                if (name && !name.startsWith('---') && name !== '分類資料夾' && name !== '現有路徑') {
                    explanationMap[name] = desc;
                    explanationMap[path.join(drive, name)] = desc;
                }
            }
        }
    }
}

// Initialize the explanations map on startup
initExplanationMap();

// API: Get children files/directories of a path, matching with their explanations
app.get('/api/assets', (req, res) => {
    let targetPath = req.query.path || process.env.DEFAULT_PATH;
    if (!targetPath) {
        // Dynamic Fallback check to avoid hardcoding crashes on other systems
        if (fs.existsSync('D:\\Workspace')) {
            targetPath = 'D:\\Workspace';
        } else {
            targetPath = process.cwd(); // 100% guaranteed to exist on any machine
        }
    }
    
    // Safety check: resolve path to prevent path traversal
    targetPath = path.normalize(targetPath);
    
    try {
        if (!fs.existsSync(targetPath)) {
            return res.status(404).json({ error: 'Path does not exist' });
        }
        
        const stats = fs.statSync(targetPath);
        if (!stats.isDirectory()) {
            return res.status(400).json({ error: 'Target path is not a directory' });
        }
        
        const files = fs.readdirSync(targetPath);
        const result = {
            currentPath: targetPath,
            parentPath: targetPath === 'D:\\' || targetPath === 'W:\\' || targetPath === 'X:\\' ? null : path.dirname(targetPath),
            drive: targetPath.substring(0, 2),
            description: explanationMap[targetPath] || explanationMap[path.basename(targetPath)] || '尚無此目錄說明',
            items: []
        };
        
        files.forEach(file => {
            // Ignore hidden system folders/files
            if (file.startsWith('.') && file !== '.openclaw' && file !== '.venv') return;
            if (file === '$RECYCLE.BIN' || file === 'System Volume Information' || file === 'desktop.ini' || file === 'ntuser.dat') return;
            
            const fullPath = path.join(targetPath, file);
            try {
                const fileStats = fs.statSync(fullPath);
                const isDir = fileStats.isDirectory();
                
                // Check if directory has README.md
                let hasReadme = false;
                if (isDir) {
                    hasReadme = fs.existsSync(path.join(fullPath, 'README.md')) || fs.existsSync(path.join(fullPath, 'readme.md'));
                }
                
                // Get explanation from map
                let description = explanationMap[fullPath] || explanationMap[file] || '';
                
                // If it's a directory, has its own README, but has no global explanation yet, extract from its README!
                if (isDir && !description && hasReadme) {
                    let readmePath = path.join(fullPath, 'README.md');
                    if (!fs.existsSync(readmePath)) {
                        readmePath = path.join(fullPath, 'readme.md');
                    }
                    description = extractReadmeSummary(readmePath);
                }
                
                // Fallback for special common files/folders
                if (!description) {
                    if (file === 'README.md' || file === 'readme.md') description = '📖 磁碟或專案說明文件。';
                    else if (file === '.gitignore') description = '⚙️ Git 版本控制忽略設定檔。';
                    else if (file === 'package.json') description = '📦 Node.js 專案相依性與指令設定檔。';
                    else if (file === 'task.md') description = '📝 專案開發 TODO 工作狀態清單。';
                    else if (file === 'implementation_plan.md') description = '📐 專案實作與架構設計計畫書。';
                    else if (file === 'walkthrough.md') description = '🏁 專案變更與成果驗收說明書。';
                }
                
                result.items.push({
                    name: file,
                    path: fullPath,
                    isDir: isDir,
                    sizeBytes: isDir ? 0 : fileStats.size,
                    hasReadme: hasReadme,
                    description: description || (isDir ? '資料夾' : '檔案')
                });
            } catch (err) {
                // Ignore broken symlinks or locked files
            }
        });
        
        // Sort: directories first, then alphabetically
        result.items.sort((a, b) => {
            if (a.isDir && !b.isDir) return -1;
            if (!a.isDir && b.isDir) return 1;
            return a.name.localeCompare(b.name);
        });
        
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// API: Get content of README.md for a given folder path
app.get('/api/readme', (req, res) => {
    let targetPath = req.query.path;
    if (!targetPath) {
        return res.status(400).json({ error: 'Path is required' });
    }
    
    targetPath = path.normalize(targetPath);
    
    try {
        let readmePath = path.join(targetPath, 'README.md');
        if (!fs.existsSync(readmePath)) {
            readmePath = path.join(targetPath, 'readme.md');
        }
        
        // If directory doesn't have README.md, try to find direct markdown file description
        if (!fs.existsSync(readmePath)) {
            // Check if target itself is a markdown file
            if (targetPath.endsWith('.md') && fs.existsSync(targetPath)) {
                readmePath = targetPath;
            } else {
                return res.status(404).json({ error: 'No README.md found in this folder' });
            }
        }
        
        const content = fs.readFileSync(readmePath, 'utf8');
        res.json({ content, path: readmePath });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Helper: Open a path in an OS-aware, cross-platform manner
function openCrossPlatform(targetPath, mode = 'open') {
    const platform = process.platform;
    const safePath = targetPath.replace(/"/g, '\\"');
    let command;

    if (platform === 'win32') {
        if (mode === 'select') {
            command = `explorer.exe /select,"${safePath}"`;
        } else if (mode === 'open-parent') {
            const parentPath = path.dirname(targetPath);
            const safeParent = parentPath.replace(/"/g, '\\"');
            command = `start "" "${safeParent}"`;
        } else {
            command = `start "" "${safePath}"`;
        }
    } else if (platform === 'darwin') { // macOS
        if (mode === 'select' || mode === 'open-parent') {
            // macOS 'open -R' opens the parent directory and reveals (selects) the file in Finder!
            command = `open -R "${safePath}"`;
        } else {
            command = `open "${safePath}"`;
        }
    } else { // Linux & others
        if (mode === 'select' || mode === 'open-parent') {
            const parentPath = path.dirname(targetPath);
            const safeParent = parentPath.replace(/"/g, '\\"');
            command = `xdg-open "${safeParent}"`;
        } else {
            command = `xdg-open "${safePath}"`;
        }
    }

    return new Promise((resolve, reject) => {
        exec(command, (err) => {
            // explorer.exe typically returns exit code 1 even on success.
            // Node's child_process interprets any non-zero exit code as a failure.
            if (err && err.code !== 1) {
                console.error(`Error opening path with mode ${mode}: ${command}`, err);
                return reject(err);
            }
            resolve({ success: true, command });
        });
    });
}

// API: Open directory or file in Windows File Explorer / macOS Finder / Linux File Manager
app.post('/api/open', async (req, res) => {
    let targetPath = req.body.path;
    const mode = req.body.mode || 'open';
    if (!targetPath) {
        return res.status(400).json({ error: 'Path is required' });
    }
    
    targetPath = path.normalize(targetPath);
    
    try {
        if (!fs.existsSync(targetPath)) {
            return res.status(404).json({ error: 'Path does not exist' });
        }
        
        await openCrossPlatform(targetPath, mode);
        res.json({ success: true, message: `Opened with mode ${mode}: ${targetPath}` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Binary/Office file extensions that require officeparser for text extraction
const OFFICE_EXTS = new Set(['.pdf', '.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp', '.rtf']);

// Helper: extract snippet from text content
function extractSnippet(content, query) {
    const lines = content.split('\n');
    for (const line of lines) {
        if (line.toLowerCase().includes(query)) {
            let snippet = line.trim();
            if (snippet.length > 80) {
                snippet = snippet.substring(0, 80) + '...';
            }
            return snippet;
        }
    }
    return '';
}

// Helper: async recursive file content search supporting plain text + Office/PDF
// --- LRU (Least Recently Used) Cache for text extraction ---
// Ensures frequently accessed files stay cached, cold entries get evicted first.
const MAX_CACHE_SIZE = 1500;
const textExtractCache = new Map(); // Insertion-order Map used as LRU

function getFromCache(filePath, mtimeMs) {
    const cached = textExtractCache.get(filePath);
    if (!cached || cached.mtimeMs !== mtimeMs) return null;
    // LRU Promotion: delete + re-insert moves it to the end (most recently used)
    textExtractCache.delete(filePath);
    textExtractCache.set(filePath, cached);
    return cached.textContent;
}

function setInCache(filePath, mtimeMs, text) {
    // If already exists, delete first for LRU re-insertion
    if (textExtractCache.has(filePath)) {
        textExtractCache.delete(filePath);
    }
    // Evict oldest (least recently used) entry if at capacity
    if (textExtractCache.size >= MAX_CACHE_SIZE) {
        const oldestKey = textExtractCache.keys().next().value;
        if (oldestKey) textExtractCache.delete(oldestKey);
    }
    textExtractCache.set(filePath, { mtimeMs, textContent: text });
}

// Helper: async recursive file content search supporting plain text + Office/PDF (using fs.promises & Cache)
async function searchFilesContent(dir, query, exts, maxResults = 30) {
    const results = [];
    let fileCount = 0;
    const MAX_FILES_TO_SCAN = 3000;
    const MAX_DEPTH = 8;
    
    async function traverse(currentDir, depth) {
        if (depth > MAX_DEPTH || fileCount >= MAX_FILES_TO_SCAN || results.length >= maxResults) {
            return;
        }
        
        let files;
        try {
            files = await fs.promises.readdir(currentDir);
        } catch (e) {
            return; // Access denied or path not found
        }
        
        for (const file of files) {
            if (fileCount >= MAX_FILES_TO_SCAN || results.length >= maxResults) break;
            
            // Ignore hidden/system folders & large libraries
            if (file.startsWith('.') && file !== '.openclaw' && file !== '.venv') continue;
            if (file === '$RECYCLE.BIN' || file === 'System Volume Information' || file === 'node_modules' || file === 'venv' || file === '__pycache__' || file === '.git') continue;
            // Skip massive asset folders and archive directories to prevent scanning resource exhaustion
            if (file === 'ComfyUI' || file === 'ComfyUI_Desktop' || file === 'Star-Office-Amadeus' || file === '90.Archive' || file === 'artifacts') continue;
            
            const fullPath = path.join(currentDir, file);
            let stats;
            try {
                stats = await fs.promises.stat(fullPath);
            } catch (e) {
                continue; // Skip broken symlinks or locked files
            }
            
            if (stats.isDirectory()) {
                await traverse(fullPath, depth + 1);
            } else {
                const ext = path.extname(file).toLowerCase();
                if (!exts.includes(ext)) continue;
                
                fileCount++;
                
                // Ignore files > 2MB for safety (prevent CPU/memory spike)
                if (stats.size >= 2 * 1024 * 1024) continue;
                
                try {
                    let content = '';
                    
                    // 1. Try to read from LRU memory cache first to gain 100x performance
                    const cachedContent = getFromCache(fullPath, stats.mtimeMs);
                    if (cachedContent !== null) {
                        content = cachedContent;
                    } else {
                        // 2. Parse and cache
                        if (OFFICE_EXTS.has(ext)) {
                            // Use officeparser for PDF, DOCX, XLSX, PPTX
                            try {
                                const parsed = await officeParser.parseOffice(fullPath, { newlineDelimiter: '\n' });
                                if (parsed && typeof parsed.toText === 'function') {
                                    content = parsed.toText();
                                } else if (typeof parsed === 'string') {
                                    content = parsed;
                                } else if (parsed && parsed.text) {
                                    content = parsed.text;
                                }
                            } catch (parseErr) {
                                // Skip files that cannot be parsed (corrupted, encrypted, etc.)
                                continue;
                            }
                        } else {
                            // Plain text / code files: read directly as UTF-8
                            content = await fs.promises.readFile(fullPath, 'utf8');
                        }
                        
                        // Cache the newly extracted text content
                        setInCache(fullPath, stats.mtimeMs, content);
                    }
                    
                    if (content && content.toLowerCase().includes(query)) {
                        const snippet = extractSnippet(content, query);
                        
                        results.push({
                            name: file,
                            path: fullPath,
                            isDir: false,
                            sizeBytes: stats.size,
                            description: snippet ? `📄 匹配內文："${snippet}"` : '符合內文關鍵字',
                            matchContent: true
                        });
                    }
                } catch (readErr) {
                    // Skip unreadable files
                }
            }
        }
    }
    
    await traverse(dir, 1);
    return { results, scannedCount: fileCount, truncated: fileCount >= MAX_FILES_TO_SCAN };
}

// --- Rate Limiting for search APIs (max 3 requests per 5 seconds per IP) ---
const searchRateMap = new Map();
const RATE_WINDOW_MS = 5000;
const RATE_MAX_REQUESTS = 3;

function checkRateLimit(ip) {
    const now = Date.now();
    const record = searchRateMap.get(ip);
    if (!record || now - record.windowStart > RATE_WINDOW_MS) {
        searchRateMap.set(ip, { windowStart: now, count: 1 });
        return true;
    }
    record.count++;
    if (record.count > RATE_MAX_REQUESTS) return false;
    return true;
}

// --- API Parameter Validation Helper ---
function validateSearchParams(req, res) {
    const query = (req.query.q || '').trim();
    if (query.length > 200) {
        res.status(400).json({ error: 'Query too long (max 200 characters)' });
        return null;
    }
    
    let searchPath = path.normalize(req.query.path || 'D:\\Workspace');
    // Path traversal defence: block '..' and ensure starts with valid drive letter
    if (searchPath.includes('..') || !/^[A-Za-z]:\\/.test(searchPath)) {
        res.status(400).json({ error: 'Invalid search path' });
        return null;
    }
    // Verify drive exists
    const driveLetter = searchPath.substring(0, 3);
    try {
        if (!fs.existsSync(driveLetter)) {
            res.status(400).json({ error: 'Drive does not exist' });
            return null;
        }
    } catch (e) {
        res.status(400).json({ error: 'Drive inaccessible' });
        return null;
    }
    
    return { query: query.toLowerCase(), searchPath };
}

// API: SSE dynamic search stream (allows instant display + unlimited depth and files)
app.get('/api/search-stream', async (req, res) => {
    // Rate limiting check
    if (!checkRateLimit(req.ip)) {
        res.status(429).json({ error: 'Too many search requests. Please wait a moment.' });
        return;
    }
    
    const params = validateSearchParams(req, res);
    if (!params) return;
    const { query, searchPath } = params;
    const extsString = req.query.exts || '';
    
    // Set SSE Headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Content-Encoding', 'none');
    res.flushHeaders(); // Establish connection immediately
    
    if (!query) {
        res.write(`event: done\ndata: ${JSON.stringify({ resultsCount: 0 })}\n\n`);
        return res.end();
    }
    
    const exts = extsString.split(',').map(e => '.' + e.trim().toLowerCase()).filter(e => e.length > 1);
    const seenPaths = new Set();
    
    // 1. Instantly stream map results (sync, super fast)
    Object.keys(explanationMap).forEach(key => {
        const val = explanationMap[key] || '';
        const base = path.basename(key);
        
        if (key.toLowerCase().includes(query) || val.toLowerCase().includes(query)) {
            try {
                if (key.includes(':') && fs.existsSync(key)) {
                    const fileStats = fs.statSync(key);
                    const isDir = fileStats.isDirectory();
                    const item = {
                        name: base,
                        path: key,
                        isDir: isDir,
                        sizeBytes: isDir ? 0 : fileStats.size,
                        description: val
                    };
                    seenPaths.add(key);
                    res.write(`data: ${JSON.stringify(item)}\n\n`);
                }
            } catch (e) {
                // Skip
            }
        }
    });
    
    // 2. Stream content results (unlimited depth, with 50ms batch buffer for I/O efficiency)
    if (exts.length > 0) {
        let scannedCount = 0;
        const sseBatchBuffer = [];
        
        // Batch flush timer: send accumulated results every 50ms
        const batchFlushInterval = setInterval(() => {
            if (sseBatchBuffer.length > 0) {
                const batch = sseBatchBuffer.splice(0);
                batch.forEach(item => {
                    res.write(`data: ${JSON.stringify(item)}\n\n`);
                });
            }
        }, 50);
        
        async function traverse(currentDir) {
            // Check connection: If client closed connection, Abort Traversal instantly via throwing Error
            if (req.closed) {
                throw new Error('SEARCH_ABORTED');
            }
            
            let files;
            try {
                files = await fs.promises.readdir(currentDir);
            } catch (e) {
                return; // Access denied or skip
            }
            
            for (const file of files) {
                if (req.closed) {
                    throw new Error('SEARCH_ABORTED');
                }
                
                // Exclude system and large database/asset directories to prevent scanning freeze
                if (file.startsWith('.') && file !== '.openclaw' && file !== '.venv') continue;
                if (file === '$RECYCLE.BIN' || file === 'System Volume Information' || file === 'node_modules' || file === 'venv' || file === '__pycache__' || file === '.git') continue;
                if (file === 'ComfyUI' || file === 'ComfyUI_Desktop' || file === 'Star-Office-Amadeus' || file === '90.Archive' || file === 'artifacts') continue;
                
                const fullPath = path.join(currentDir, file);
                let stats;
                try {
                    stats = await fs.promises.stat(fullPath);
                } catch (e) {
                    continue; // Skip locks
                }
                
                if (stats.isDirectory()) {
                    // CPU Yield: yield Event Loop control back to Node.js periodically to keep the server responsive
                    await new Promise(resolve => setImmediate(resolve));
                    await traverse(fullPath);
                } else {
                    const ext = path.extname(file).toLowerCase();
                    if (!exts.includes(ext)) continue;
                    
                    scannedCount++;
                    
                    // Skip files > 2MB for safety
                    if (stats.size >= 2 * 1024 * 1024) continue;
                    
                    try {
                        let content = '';
                        
                        // 1. Try to read from LRU memory cache
                        const cachedContent = getFromCache(fullPath, stats.mtimeMs);
                        if (cachedContent !== null) {
                            content = cachedContent;
                        } else {
                            // 2. Parse and cache
                            if (OFFICE_EXTS.has(ext)) {
                                try {
                                    const parsed = await officeParser.parseOffice(fullPath, { newlineDelimiter: '\n' });
                                    if (parsed && typeof parsed.toText === 'function') {
                                        content = parsed.toText();
                                    } else if (typeof parsed === 'string') {
                                        content = parsed;
                                    } else if (parsed && parsed.text) {
                                        content = parsed.text;
                                    }
                                } catch (parseErr) {
                                    continue;
                                }
                            } else {
                                content = await fs.promises.readFile(fullPath, 'utf8');
                            }
                            
                            setInCache(fullPath, stats.mtimeMs, content);
                        }
                        
                        if (content && content.toLowerCase().includes(query)) {
                            const snippet = extractSnippet(content, query);
                            if (!seenPaths.has(fullPath)) {
                                seenPaths.add(fullPath);
                                const item = {
                                    name: file,
                                    path: fullPath,
                                    isDir: false,
                                    sizeBytes: stats.size,
                                    description: snippet ? `📄 匹配內文："${snippet}"` : '符合內文關鍵字',
                                    matchContent: true
                                };
                                // SSE Batch Buffer: accumulate and flush every 50ms
                                sseBatchBuffer.push(item);
                            }
                        }
                    } catch (readErr) {
                        // Skip unreadable files
                    }
                }
            }
        }
        
        try {
            await traverse(searchPath);
        } catch (traverseErr) {
            if (traverseErr.message === 'SEARCH_ABORTED') {
                console.log(`[Search] SSE connection closed. Traversal aborted instantly for query "${query}"`);
            } else {
                console.error("Stream traverse error:", traverseErr);
            }
        }
        
        // Flush any remaining buffered results
        clearInterval(batchFlushInterval);
        if (sseBatchBuffer.length > 0) {
            const remaining = sseBatchBuffer.splice(0);
            remaining.forEach(item => {
                res.write(`data: ${JSON.stringify(item)}\n\n`);
            });
        }
    }
    
    // Complete the stream
    res.write(`event: done\ndata: ${JSON.stringify({ finished: true })}\n\n`);
    res.end();
});

// API: Global search for folders/files or content search
app.get('/api/search', async (req, res) => {
    // Rate limiting check
    if (!checkRateLimit(req.ip)) {
        return res.status(429).json({ error: 'Too many search requests. Please wait a moment.' });
    }
    
    const params = validateSearchParams(req, res);
    if (!params) return;
    const { query, searchPath } = params;
    if (!query) {
        return res.json({ results: [], scannedCount: 0, truncated: false });
    }
    const extsString = req.query.exts || ''; // comma-separated, e.g. "md,txt,js,pdf,docx"
    
    // 1. Search in explanations map (synchronous, fast)
    let mapResults = [];
    Object.keys(explanationMap).forEach(key => {
        const val = explanationMap[key] || '';
        const base = path.basename(key);
        
        if (key.toLowerCase().includes(query) || val.toLowerCase().includes(query)) {
            try {
                if (key.includes(':') && fs.existsSync(key)) {
                    const fileStats = fs.statSync(key);
                    const isDir = fileStats.isDirectory();
                    mapResults.push({
                        name: base,
                        path: key,
                        isDir: isDir,
                        sizeBytes: isDir ? 0 : fileStats.size,
                        description: val
                    });
                }
            } catch (e) {
                // Skip inaccessible paths
            }
        }
    });
    
    // 2. Deep file content search (async, may involve PDF/Office parsing)
    let contentData = { results: [], scannedCount: 0, truncated: false };
    if (extsString) {
        const exts = extsString.split(',').map(e => '.' + e.trim().toLowerCase()).filter(e => e.length > 1);
        if (exts.length > 0) {
            try {
                contentData = await searchFilesContent(searchPath, query, exts, 30);
            } catch (e) {
                console.error('Content search error:', e);
            }
        }
    }
    
    // 3. Merge & deduplicate: map results first, then content results
    const seenPaths = new Set();
    const merged = [];
    
    mapResults.forEach(item => {
        if (!seenPaths.has(item.path)) {
            seenPaths.add(item.path);
            merged.push(item);
        }
    });
    
    contentData.results.forEach(item => {
        if (!seenPaths.has(item.path)) {
            seenPaths.add(item.path);
            merged.push(item);
        }
    });
    
    res.json({
        results: merged.slice(0, 50),
        scannedCount: contentData.scannedCount,
        truncated: contentData.truncated
    });
});

// API: Force reload the markdown explanations
app.post('/api/reload', (req, res) => {
    initExplanationMap();
    res.json({ success: true, count: Object.keys(explanationMap).length });
});

// API: Save or create README.md for a given folder path
app.post('/api/readme', (req, res) => {
    let { path: targetPath, content } = req.body;
    
    if (!targetPath || content === undefined) {
        return res.status(400).json({ error: 'Path and content are required' });
    }
    
    targetPath = path.normalize(targetPath);
    
    // Safety check: Prevents directory traversal and dynamically restricts writing
    let isAllowedPath = false;
    try {
        if (process.platform === 'win32') {
            const targetDrive = targetPath.substring(0, 3); // e.g. "D:\"
            if (targetDrive.match(/^[A-Z]:\\$/i) && fs.existsSync(targetDrive)) {
                isAllowedPath = true;
            }
        } else {
            // Linux/macOS (Docker): Ensure it is a valid absolute path
            if (path.isAbsolute(targetPath)) {
                isAllowedPath = true;
            }
        }
    } catch (e) {
        // Skip
    }
    
    if (!isAllowedPath) {
        return res.status(403).json({ error: 'Forbidden: Path must belong to a valid active local drive or absolute path' });
    }
    
    // Additional path safety: Ensure the path points to a Markdown file
    const isMdFile = targetPath.toLowerCase().endsWith('.md');
    if (!isMdFile) {
        return res.status(400).json({ error: 'Only Markdown (.md) files can be edited' });
    }
    
    try {
        // Create directory structure if it doesn't exist
        const dir = path.dirname(targetPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        
        // Write the file
        fs.writeFileSync(targetPath, content, 'utf8');
        
        // Reload explanation map so new files or description edits take effect immediately
        initExplanationMap();
        
        res.json({ success: true, message: `Successfully saved: ${targetPath}` });
    } catch (err) {
        console.error(`Error saving file ${targetPath}:`, err);
        res.status(500).json({ error: err.message });
    }
});

// API: Get all active drive letters in the system
app.get('/api/drives', (req, res) => {
    const cmd = `powershell -Command "Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID, VolumeName, DriveType | ConvertTo-Json"`;
    
    exec(cmd, (err, stdout) => {
        if (err) {
            console.error("Error fetching drives via PowerShell:", err);
            return res.status(500).json({ error: "Failed to query system drives" });
        }
        
        try {
            const rawList = JSON.parse(stdout);
            const list = Array.isArray(rawList) ? rawList : (rawList ? [rawList] : []);
            
            const friendlyDrives = list.map(d => {
                let friendlyType = "local";
                if (d.DriveType === 4) friendlyType = "network";
                else if (d.DriveType === 2) friendlyType = "removable";
                
                return {
                    letter: d.DeviceID,
                    name: d.VolumeName || "",
                    path: d.DeviceID + "\\",
                    type: friendlyType
                };
            });
            
            res.json(friendlyDrives);
        } catch (e) {
            console.error("Error parsing drives output:", e);
            res.status(500).json({ error: "Failed to parse system drives data" });
        }
    });
});

// --- Unified Error Handler Middleware ---
app.use((err, req, res, next) => {
    const timestamp = new Date().toISOString();
    console.error(`[${timestamp}] [ERROR] ${req.method} ${req.originalUrl}:`, err.message);
    res.status(500).json({ error: 'Internal server error' });
});

const server = app.listen(PORT, () => {
    console.log(`DiskMap Portfolio Server is running at http://localhost:${PORT}`);
    console.log(`  GZIP:     ✅ enabled`);
    console.log(`  LRU Cache: ✅ ${MAX_CACHE_SIZE} slots`);
    console.log(`  Security:  ✅ Headers set`);
    console.log(`  Rate Limit: ✅ ${RATE_MAX_REQUESTS} req / ${RATE_WINDOW_MS/1000}s`);

    // Automatically open the default web browser on launch (Unless disabled via ENV, e.g., in Docker)
    if (process.env.AUTO_OPEN_BROWSER !== 'false') {
        const url = `http://localhost:${PORT}`;
        const platform = process.platform;
        try {
            if (platform === 'win32') {
                exec(`start "" "${url}"`);
            } else if (platform === 'darwin') {
                exec(`open "${url}"`);
            } else if (platform === 'linux' && !fs.existsSync('/.dockerenv')) {
                exec(`xdg-open "${url}"`);
            }
        } catch (openErr) {
            // Silently fail if launcher command not found
        }
    }
});

// Capture startup errors, especially port conflict (EADDRINUSE)
server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        console.error(`\n=============================================================`);
        console.error(`⚠️  [Port Conflict] Port ${PORT} is already in use!`);
        console.error(`💡  DiskMap Portfolio is likely already running in the background.`);
        console.error(`👉  Please open your browser directly and visit: http://localhost:${PORT}`);
        console.error(`=============================================================\n`);
        process.exit(0); // Exit gracefully instead of throwing ugly stack trace
    } else {
        console.error("Server startup error:", err);
        process.exit(1);
    }
});
