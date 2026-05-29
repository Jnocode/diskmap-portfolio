/* ==========================================================================
   DiskMap Portfolio Core Frontend Script
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {
    // Current state
    let currentPath = '';
    let isSearching = false;
    let activeReadmePath = '';
    let activeReadmeContent = '';
    let isEditMode = false;
    let currentEventSource = null;
    
    // Search History (localStorage)
    const SEARCH_HISTORY_KEY = 'diskmap_search_history';
    const MAX_SEARCH_HISTORY = 10;
    
    function getSearchHistory() {
        try {
            return JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY)) || [];
        } catch (e) { return []; }
    }
    
    function addToSearchHistory(query) {
        if (!query || query.length < 2) return;
        let history = getSearchHistory();
        history = history.filter(h => h !== query); // Remove duplicate
        history.unshift(query); // Add to front
        if (history.length > MAX_SEARCH_HISTORY) history = history.slice(0, MAX_SEARCH_HISTORY);
        localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history));
        renderSearchHistory();
    }
    
    function renderSearchHistory() {
        const container = document.getElementById('searchHistoryContainer');
        if (!container) return;
        const history = getSearchHistory();
        if (history.length === 0) {
            container.style.display = 'none';
            return;
        }
        container.style.display = 'flex';
        container.innerHTML = history.map(h =>
            `<span class="search-history-tag" data-query="${h.replace(/"/g, '&quot;')}">${h}</span>`
        ).join('');
    }
    
    // DOM Elements
    const itemsGrid = document.getElementById('itemsGrid');
    const currentDirTitle = document.getElementById('currentDirTitle');
    const currentFullPath = document.getElementById('currentFullPath');
    const currentDirDesc = document.getElementById('currentDirDesc');
    const breadcrumbsContainer = document.getElementById('breadcrumbs');
    const searchInput = document.getElementById('searchInput');
    const searchBtn = document.getElementById('searchBtn');
    const openExplorerBtn = document.getElementById('openExplorerBtn');
    const searchProgressBarWrap = document.getElementById('searchProgressBarWrap');
    const searchProgressBar = document.getElementById('searchProgressBar');
    const reloadBtn = document.getElementById('reloadBtn');
    const panelContent = document.getElementById('panelContent');
    const searchResultsHeader = document.getElementById('searchResultsHeader');
    const clearSearchBtn = document.getElementById('clearSearchBtn');
    const contextMenu = document.getElementById('contextMenu');
    
    // Wiki Editor Elements
    const panelActions = document.getElementById('panelActions');
    const editReadmeBtn = document.getElementById('editReadmeBtn');
    const saveReadmeBtn = document.getElementById('saveReadmeBtn');
    const cancelReadmeBtn = document.getElementById('cancelReadmeBtn');
    const readmeView = document.getElementById('readmeView');
    const readmeEditor = document.getElementById('readmeEditor');
    const readmeTextarea = document.getElementById('readmeTextarea');
    
    // Sidebar nav container for logical drives
    const diskNavContainer = document.getElementById('diskNavContainer');
    
    // Initialize Markdown-It with Highlight.js integration
    let md;
    if (window.markdownit) {
        md = window.markdownit({
            html: true,
            linkify: true,
            typographer: true,
            highlight: function(str, lang) {
                if (window.hljs) {
                    if (lang && window.hljs.getLanguage(lang)) {
                        try {
                            return '<pre class="hljs"><code>' + window.hljs.highlight(str, { language: lang }).value + '</code></pre>';
                        } catch (__) {}
                    }
                    // Auto-detect language
                    try {
                        return '<pre class="hljs"><code>' + window.hljs.highlightAuto(str).value + '</code></pre>';
                    } catch (__) {}
                }
                return '<pre class="hljs"><code>' + md.utils.escapeHtml(str) + '</code></pre>';
            }
        });
    }

    // Interactive Neon Progress Bar Simulation logic
    let progressInterval = null;
    
    function startProgressSim() {
        if (progressInterval) clearInterval(progressInterval);
        if (searchProgressBarWrap && searchProgressBar) {
            searchProgressBarWrap.style.display = 'block';
            searchProgressBar.style.width = '0%';
            
            let width = 0;
            // Ease-in kickstart: jump to 45% immediately
            setTimeout(() => {
                searchProgressBar.style.width = '45%';
                width = 45;
            }, 50);
            
            // Decelerating Ease-in-between: creep from 45% to 90%
            progressInterval = setInterval(() => {
                if (width < 90) {
                    width += Math.random() * 6;
                    if (width > 90) width = 90;
                    searchProgressBar.style.width = `${width}%`;
                }
            }, 250);
        }
    }
    
    function endProgressSim() {
        if (progressInterval) clearInterval(progressInterval);
        if (searchProgressBarWrap && searchProgressBar) {
            // Speed trigger: immediately pull to 100% on fetch success
            searchProgressBar.style.width = '100%';
            
            // Shimmer fade-out sequence
            setTimeout(() => {
                searchProgressBarWrap.style.opacity = '0';
                searchProgressBarWrap.style.transition = 'opacity 0.4s ease-out';
                
                setTimeout(() => {
                    searchProgressBarWrap.style.display = 'none';
                    searchProgressBarWrap.style.opacity = '1';
                    searchProgressBarWrap.style.transition = '';
                    searchProgressBar.style.width = '0%';
                }, 400);
            }, 300);
        }
    }

    // 1. Fetch and render directory assets
    async function loadDirectory(path) {
        // Close any active SSE streaming connections when switching directories
        if (currentEventSource) {
            currentEventSource.close();
            currentEventSource = null;
        }
        
        isSearching = false;
        searchResultsHeader.style.display = 'none';
        
        try {
            const response = await fetch(`/api/assets?path=${encodeURIComponent(path)}`);
            const data = await response.json();
            
            if (response.ok) {
                currentPath = data.currentPath;
                updateDirectoryUI(data);
                
                // Active status synchronization on sidebar drive buttons
                syncSidebarActive(currentPath);
                
                // Automatically try to load README.md for this directory
                loadReadme(currentPath);
            } else {
                let errorMsg = data.error || '未知錯誤';
                if (errorMsg === 'Path does not exist') {
                    errorMsg = '路徑不存在。如果此磁碟為虛擬/雲端磁碟（如 Google Drive / OneDrive），請先確認其客戶端是否已啟動並連線，或是路徑是否正確。';
                }
                alert(`載入目錄失敗：\n${errorMsg}`);
            }
        } catch (err) {
            console.error('Error loading directory:', err);
            alert(`載入目錄失敗：系統連線異常`);
        }
    }

    // 2. Update the main UI with folder data
    function updateDirectoryUI(data) {
        // Set Header card info
        currentFullPath.textContent = data.currentPath;
        currentDirDesc.textContent = data.description;
        
        // Dynamic title based on directory name
        const folderName = data.currentPath === 'D:\\' || data.currentPath === 'W:\\' || data.currentPath === 'X:\\' 
            ? `${data.drive} 槽根目錄` 
            : data.currentPath.split(pathSeparator(data.currentPath)).pop();
        currentDirTitle.textContent = folderName;
        
        // Build Breadcrumbs
        buildBreadcrumbs(data.currentPath);
        
        // Render Items Grid
        renderItems(data.items);
    }

    // 3. Render folder and file cards
    function renderItems(items) {
        itemsGrid.innerHTML = '';
        
        if (items.length === 0) {
            itemsGrid.innerHTML = `
                <div class="empty-state" style="grid-column: 1 / -1; height: 200px;">
                    <div class="empty-icon-wrap" style="width: 50px; height: 50px; font-size: 1.2rem; margin-bottom: 10px;">
                        <i class="fa-regular fa-folder-open"></i>
                    </div>
                    <h3>此目錄下為空</h3>
                    <p style="font-size: 0.8rem;">沒有找到子資料夾或檔案。</p>
                </div>
            `;
            return;
        }
        items.forEach(item => {
            const card = createItemCard(item);
            itemsGrid.appendChild(card);
        });
    }
    
    // Incremental card append (for SSE streaming, avoids full re-render)
    function appendItemCard(item) {
        const card = createItemCard(item);
        itemsGrid.appendChild(card);
    }
    
    // Factor out card creation for both renderItems and appendItemCard
    function createItemCard(item) {
        const card = document.createElement('div');
        card.className = `item-card ${item.isDir ? 'folder' : 'file'}`;
        card.setAttribute('data-path', item.path);
        
        // Icon selection
        let iconClass = 'fa-solid fa-file';
        if (item.isDir) {
            iconClass = 'fa-solid fa-folder';
        } else {
            const ext = item.name.split('.').pop().toLowerCase();
            if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'].includes(ext)) iconClass = 'fa-solid fa-file-image';
            else if (['mp3', 'wav', 'flac', 'aac'].includes(ext)) iconClass = 'fa-solid fa-file-audio';
            else if (['mp4', 'mkv', 'avi', 'mov'].includes(ext)) iconClass = 'fa-solid fa-file-video';
            else if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) iconClass = 'fa-solid fa-file-zipper';
            else if (ext === 'md') iconClass = 'fa-solid fa-file-pen';
            else if (['json', 'js', 'py', 'html', 'css', 'ts', 'yml', 'yaml', 'cmd', 'sh'].includes(ext)) iconClass = 'fa-solid fa-file-code';
        }
        
        const formattedSize = !item.isDir ? formatBytes(item.sizeBytes) : '';
        let tagsHTML = '';
        if (item.hasReadme) {
            tagsHTML += `<span class="tag-badge readme-tag"><i class="fa-solid fa-scroll"></i> README</span>`;
        }
        
        const escapeHTML = (str) => str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
        
        let rawDesc = item.description || (item.isDir ? '資料夾' : '檔案');
        let descHTML = escapeHTML(rawDesc);
        
        if (isSearching) {
            const query = searchInput.value.trim();
            if (query) {
                try {
                    const escapedQuery = query.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
                    const regex = new RegExp(`(${escapedQuery})`, 'gi');
                    descHTML = descHTML.replace(regex, '<mark class="search-highlight">$1</mark>');
                } catch (e) {}
            }
        }
        
        card.innerHTML = `
            <div class="item-icon-row">
                <i class="${iconClass} item-icon"></i>
                <div class="item-badges">${tagsHTML}</div>
            </div>
            <h3 class="item-name" title="${escapeHTML(item.name)}">${escapeHTML(item.name)}</h3>
            <p class="item-desc" title="${escapeHTML(rawDesc)}">${descHTML}</p>
            <div class="item-footer">
                <span>${formattedSize}</span>
                <button class="open-trigger" data-path="${escapeHTML(item.path)}">
                    開啟 <i class="fa-solid fa-arrow-up-right-from-square"></i>
                </button>
            </div>
        `;
        
        // Click handler
        card.addEventListener('click', (e) => {
            if (e.target.closest('.open-trigger')) {
                e.stopPropagation();
                openLocalPath(e.target.closest('.open-trigger').getAttribute('data-path'));
                return;
            }
            if (item.isDir) {
                loadDirectory(item.path);
            } else {
                if (item.name.toLowerCase().endsWith('.md')) {
                    renderMarkdownFile(item.path);
                } else {
                    showFileDetail(item);
                }
            }
        });
        
        // Right-click context menu
        card.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            showContextMenu(e, item);
        });
        
        return card;
    }

    // 4. Open folder or file in Windows File Explorer
    async function openLocalPath(path, mode = 'open') {
        try {
            const response = await fetch('/api/open', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path: path, mode: mode })
            });
            const data = await response.json();
            if (!response.ok) {
                alert(`Error opening folder: ${data.error}`);
            }
        } catch (err) {
            console.error('Error sending open path request:', err);
        }
    }

    // 5. Load README for the current folder
    async function loadReadme(folderPath) {
        // Clear editor active state
        activeReadmePath = path.join(folderPath, 'README.md');
        activeReadmeContent = '';
        panelActions.style.display = 'none';
        
        readmeView.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon-wrap" style="animation: spin 2s linear infinite;">
                    <i class="fa-solid fa-spinner"></i>
                </div>
                <h3>讀取說明文件中...</h3>
                <p>正在尋找資料夾底下的 README.md 檔案以渲染履歷記錄。</p>
            </div>
        `;
        
        readmeView.style.display = 'block';
        readmeEditor.style.display = 'none';
        
        try {
            const response = await fetch(`/api/readme?path=${encodeURIComponent(folderPath)}`);
            const data = await response.json();
            
            if (response.ok) {
                activeReadmePath = data.path; // Get real path from server
                activeReadmeContent = data.content;
                renderMarkdown(data.content);
                panelActions.style.display = 'flex';
                editReadmeBtn.style.display = 'flex';
                saveReadmeBtn.style.display = 'none';
                cancelReadmeBtn.style.display = 'none';
            } else {
                showEmptyReadmeState();
            }
        } catch (err) {
            showEmptyReadmeState();
        }
    }

    // Render custom markdown file on click
    async function renderMarkdownFile(filePath) {
        activeReadmePath = filePath;
        activeReadmeContent = '';
        panelActions.style.display = 'none';
        
        readmeView.innerHTML = `
            <div class="empty-state">
                <i class="fa-solid fa-spinner fa-spin"></i>
                <p>讀取 Markdown 檔案...</p>
            </div>
        `;
        
        readmeView.style.display = 'block';
        readmeEditor.style.display = 'none';
        
        try {
            const response = await fetch(`/api/readme?path=${encodeURIComponent(filePath)}`);
            const data = await response.json();
            if (response.ok) {
                activeReadmePath = data.path;
                activeReadmeContent = data.content;
                renderMarkdown(data.content);
                panelActions.style.display = 'flex';
                editReadmeBtn.style.display = 'flex';
                saveReadmeBtn.style.display = 'none';
                cancelReadmeBtn.style.display = 'none';
            } else {
                showEmptyReadmeState();
            }
        } catch (err) {
            showEmptyReadmeState();
        }
    }

    // Render markdown text in the right sidebar
    function renderMarkdown(content) {
        if (!md) {
            readmeView.innerHTML = `<pre class="markdown-body">${content}</pre>`;
            return;
        }
        
        // Translate GitHub style alerts before parsing
        const preprocessed = preprocessMarkdownAlerts(content);
        const html = md.render(preprocessed);
        
        readmeView.innerHTML = `<div class="markdown-body">${html}</div>`;
        
        // Make all external or local links in markdown interactive
        const links = readmeView.querySelectorAll('.markdown-body a');
        links.forEach(link => {
            const href = link.getAttribute('href');
            // If it's a file:// absolute link, we can enable click to open in Explorer!
            if (href && (href.startsWith('file:///') || href.includes(':'))) {
                link.addEventListener('click', (e) => {
                    e.preventDefault();
                    // Clean URL file protocol
                    let cleanPath = href.replace('file:///', '');
                    // Decode URL characters (e.g. %20 -> space)
                    cleanPath = decodeURIComponent(cleanPath);
                    // On Windows, fix slashes
                    cleanPath = cleanPath.replace(/\//g, '\\');
                    
                    openLocalPath(cleanPath);
                });
                link.style.borderBottom = '1px dashed var(--color-cyan)';
                link.style.cursor = 'pointer';
                link.setAttribute('title', '點選直接在檔案總管中開啟此路徑');
            }
        });
    }

    // Translate GitHub Alerts in Markdown
    function preprocessMarkdownAlerts(text) {
        return text
            .replace(/>\s*\[!NOTE\]/gi, '> **💡 備註說明：**')
            .replace(/>\s*\[!TIP\]/gi, '> **🍀 開發提醒與技巧：**')
            .replace(/>\s*\[!IMPORTANT\]/gi, '> **⚠️ 核心重要事項：**')
            .replace(/>\s*\[!WARNING\]/gi, '> **🔥 風險與警告：**')
            .replace(/>\s*\[!CAUTION\]/gi, '> **🛑 高危動作防範：**');
    }

    // Show details for files that aren't Markdown
    function showFileDetail(item) {
        activeReadmePath = '';
        activeReadmeContent = '';
        panelActions.style.display = 'none';
        
        const formattedSize = formatBytes(item.sizeBytes);
        const ext = item.name.split('.').pop().toUpperCase();
        
        readmeView.innerHTML = `
            <div class="markdown-body">
                <h1>📄 ${item.name}</h1>
                <p>這是一個本機實體檔案。您可以點擊中央卡片右下角的<strong>「開啟」</strong>按鈕，使用系統預設的應用程式開啟此檔案。</p>
                <hr>
                <h3>檔案屬性：</h3>
                <table>
                    <tr>
                        <th>屬性</th>
                        <th>詳細資訊</th>
                    </tr>
                    <tr>
                        <td>檔案名稱</td>
                        <td><code>${item.name}</code></td>
                    </tr>
                    <tr>
                        <td>類型</td>
                        <td>${ext} 檔案</td>
                    </tr>
                    <tr>
                        <td>檔案大小</td>
                        <td><code>${formattedSize}</code></td>
                    </tr>
                    <tr>
                        <td>本機路徑</td>
                        <td><code>${item.path}</code></td>
                    </tr>
                    <tr>
                        <td>中文說明</td>
                        <td>${item.description || '未提供特別說明'}</td>
                    </tr>
                </table>
                <br>
                <button class="glow-btn" id="panelOpenFileBtn" style="width: 100%; justify-content: center;">
                    <i class="fa-solid fa-arrow-up-right-from-square"></i> 點此直接開啟該檔案
                </button>
            </div>
        `;
        
        readmeView.style.display = 'block';
        readmeEditor.style.display = 'none';
        
        document.getElementById('panelOpenFileBtn').addEventListener('click', () => {
            openLocalPath(item.path);
        });
    }

    function showEmptyReadmeState() {
        activeReadmeContent = '';
        panelActions.style.display = 'none';
        
        readmeView.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon-wrap">
                    <i class="fa-solid fa-scroll"></i>
                </div>
                <h3>無 README 說明</h3>
                <p>此目錄下沒有發現 README.md 檔案。您可以隨時在此處直接建立說明文件，網頁將自動為您在此資料夾中渲染與同步說明！</p>
                <button class="create-readme-btn" id="createReadmeBtn">
                    <i class="fa-solid fa-plus"></i> 新增說明文件 (README)
                </button>
            </div>
        `;
        
        readmeView.style.display = 'block';
        readmeEditor.style.display = 'none';
        
        const createReadmeBtn = document.getElementById('createReadmeBtn');
        if (createReadmeBtn) {
            createReadmeBtn.addEventListener('click', () => {
                enterEditMode();
            });
        }
    }

    // Enter Markdown Edit Mode
    function enterEditMode() {
        isEditMode = true;
        
        // If content is empty (new file), create a basic template
        if (!activeReadmeContent) {
            const pathParts = activeReadmePath.split(pathSeparator(activeReadmePath));
            // e.g. path is D:\Workspace\03.Dev_Projects\README.md -> parent folder is 03.Dev_Projects
            const parentFolder = pathParts[pathParts.length - 2] || '新目錄';
            activeReadmeContent = `# 📂 ${parentFolder}\n\n在此寫入該資料夾的中文說明與開發/履歷紀錄...\n\n### 🛠️ 專案概述\n- \n\n### 📝 開發歷程與成就\n- `;
        }
        
        readmeTextarea.value = activeReadmeContent;
        
        readmeView.style.display = 'none';
        readmeEditor.style.display = 'block';
        
        panelActions.style.display = 'flex';
        editReadmeBtn.style.display = 'none';
        saveReadmeBtn.style.display = 'flex';
        cancelReadmeBtn.style.display = 'flex';
        
        readmeTextarea.focus();
    }
    
    // Exit Edit Mode and return to Preview
    function exitEditMode(saveSuccess = false) {
        isEditMode = false;
        
        readmeView.style.display = 'block';
        readmeEditor.style.display = 'none';
        
        if (activeReadmePath) {
            panelActions.style.display = 'flex';
            editReadmeBtn.style.display = 'flex';
            saveReadmeBtn.style.display = 'none';
            cancelReadmeBtn.style.display = 'none';
        } else {
            panelActions.style.display = 'none';
        }
    }

    // Save README markdown content to backend
    async function saveReadme() {
        const content = readmeTextarea.value;
        saveReadmeBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 儲存中...';
        saveReadmeBtn.disabled = true;
        
        try {
            const response = await fetch('/api/readme', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    path: activeReadmePath,
                    content: content
                })
            });
            const data = await response.json();
            
            if (response.ok) {
                // Update active content
                activeReadmeContent = content;
                
                // Show success animation on save button
                saveReadmeBtn.innerHTML = '<i class="fa-solid fa-check"></i> 儲存成功';
                saveReadmeBtn.style.backgroundColor = 'rgba(0, 230, 118, 0.25)';
                saveReadmeBtn.style.borderColor = 'var(--color-success)';
                
                setTimeout(async () => {
                    // Restore save button style
                    saveReadmeBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> 儲存';
                    saveReadmeBtn.style.backgroundColor = '';
                    saveReadmeBtn.style.borderColor = '';
                    saveReadmeBtn.disabled = false;
                    
                    // Exit edit mode and reload content
                    exitEditMode(true);
                    renderMarkdown(activeReadmeContent);
                    
                    // Auto reload workspace map & directory list to refresh the description
                    await fetch('/api/reload', { method: 'POST' });
                    loadDirectory(currentPath);
                }, 1000);
            } else {
                alert(`Error saving file: ${data.error}`);
                saveReadmeBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> 儲存';
                saveReadmeBtn.disabled = false;
            }
        } catch (err) {
            console.error('Error saving readme:', err);
            alert(`Error saving file: ${err.message}`);
            saveReadmeBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> 儲存';
            saveReadmeBtn.disabled = false;
        }
    }

    // 6. Search System
    let searchTimeout = null;

    // Trigger search immediately on Enter
    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            const query = searchInput.value.trim();
            if (searchTimeout) clearTimeout(searchTimeout);
            if (query) {
                performSearch(query);
            } else {
                loadDirectory(currentPath);
            }
        }
    });

    searchInput.addEventListener('input', () => {
        const query = searchInput.value.trim();
        
        if (searchTimeout) clearTimeout(searchTimeout);
        
        if (!query) {
            loadDirectory(currentPath);
        }
    });

    // Trigger search immediately on magnifying glass button click
    if (searchBtn) {
        searchBtn.addEventListener('click', () => {
            const query = searchInput.value.trim();
            if (searchTimeout) clearTimeout(searchTimeout);
            if (query) {
                performSearch(query);
            } else {
                loadDirectory(currentPath);
            }
        });
    }

    async function performSearch(query) {
        isSearching = true;
        searchResultsHeader.style.display = 'flex';
        
        // 1. Close any active SSE search session first to yield backend resources
        if (currentEventSource) {
            currentEventSource.close();
            currentEventSource = null;
        }
        
        // Start live simulated neon progress bar
        startProgressSim();
        
        // Clear main assets grid to prepare for streaming flow
        itemsGrid.innerHTML = '';
        
        // Collect checked extensions
        const checkedExts = [];
        const checkboxes = document.querySelectorAll('.ext-checkbox');
        checkboxes.forEach(cb => {
            if (cb.checked) {
                checkedExts.push(cb.value);
            }
        });
        
        const extsParam = checkedExts.join(',');
        
        // Render search titles instantly
        currentDirTitle.textContent = `搜尋: "${query}"`;
        currentFullPath.textContent = `內文檢索目錄: ${currentPath}`;
        currentDirDesc.textContent = `正深度穿透磁碟，進行大範圍檔案檢索中...`;
        breadcrumbsContainer.innerHTML = `<span class="breadcrumb-item">搜尋系統</span>`;
        
        const results = [];
        
        // Initialize SSE connection for dynamic push
        const streamUrl = `/api/search-stream?q=${encodeURIComponent(query)}&path=${encodeURIComponent(currentPath)}&exts=${encodeURIComponent(extsParam)}`;
        currentEventSource = new EventSource(streamUrl);
        
        // Message listener: stream results INCREMENTALLY!
        currentEventSource.onmessage = (event) => {
            try {
                const item = JSON.parse(event.data);
                if (item && item.path) {
                    results.push(item);
                    
                    // Incremental DOM append (no full re-render!)
                    appendItemCard(item);
                    
                    // Live counting info
                    currentDirDesc.textContent = `🔍 正在穿透檢索中... 累計尋獲 ${results.length} 個項目。`;
                }
            } catch (err) {
                console.error("SSE parse error:", err);
            }
        };
        
        // Error listener
        currentEventSource.onerror = (err) => {
            console.error("SSE connection error or closed:", err);
            if (currentEventSource) {
                currentEventSource.close();
                currentEventSource = null;
            }
            endProgressSim();
        };
        
        // Completed listener: sort once and re-render final grid
        currentEventSource.addEventListener('done', (event) => {
            if (currentEventSource) {
                currentEventSource.close();
                currentEventSource = null;
            }
            
            endProgressSim();
            
            // Save query to search history
            addToSearchHistory(query);
            
            // Final sort (directories first, then alphabetically) — only once!
            results.sort((a, b) => {
                if (a.isDir && !b.isDir) return -1;
                if (!a.isDir && b.isDir) return 1;
                return a.name.localeCompare(b.name);
            });
            renderItems(results);
            
            currentDirDesc.textContent = `✅ 搜尋完畢！共穿透尋獲 ${results.length} 個符合搜尋條件的資料夾、檔案或匹配內文。`;
            
            if (results.length === 0) {
                itemsGrid.innerHTML = `
                    <div class="empty-state" style="grid-column: 1 / -1; height: 200px;">
                        <div class="empty-icon-wrap" style="width: 50px; height: 50px; font-size: 1.2rem; margin-bottom: 10px;">
                            <i class="fa-solid fa-magnifying-glass-minus"></i>
                        </div>
                        <h3>未尋獲任何符合項目</h3>
                        <p style="font-size: 0.8rem;">在不設上限的全面穿透中，未發現包含關鍵字 "${query}" 的內容。</p>
                    </div>
                `;
            }
        });
    }

    clearSearchBtn.addEventListener('click', () => {
        searchInput.value = '';
        loadDirectory(currentPath);
    });

    // 7. Dynamic Breadcrumbs builder
    function buildBreadcrumbs(pathStr) {
        breadcrumbsContainer.innerHTML = '';
        
        const drive = pathStr.substring(0, 3); // e.g. "D:\" or "W:\"
        const relativeParts = pathStr.replace(drive, '').split(pathSeparator(pathStr)).filter(Boolean);
        
        // 1. Root / Drive Breadcrumb
        const rootItem = document.createElement('span');
        rootItem.className = 'breadcrumb-item';
        rootItem.textContent = drive;
        rootItem.addEventListener('click', () => loadDirectory(drive));
        breadcrumbsContainer.appendChild(rootItem);
        
        let pathAccumulator = drive;
        
        // 2. Subfolders Breadcrumbs
        relativeParts.forEach((part, index) => {
            // Add separator
            const separator = document.createElement('span');
            separator.className = 'breadcrumb-separator';
            separator.innerHTML = '<i class="fa-solid fa-chevron-right" style="font-size: 0.7rem;"></i>';
            breadcrumbsContainer.appendChild(separator);
            
            pathAccumulator = path.join(pathAccumulator, part);
            
            const item = document.createElement('span');
            item.className = 'breadcrumb-item';
            item.textContent = part;
            
            const capturedPath = pathAccumulator;
            
            // If it is the last item, make it active
            if (index === relativeParts.length - 1) {
                item.classList.add('active');
            } else {
                item.addEventListener('click', () => loadDirectory(capturedPath));
            }
            
            breadcrumbsContainer.appendChild(item);
        });
    }

    // Helper functions
    function pathSeparator(pathStr) {
        return pathStr.includes('/') ? '/' : '\\';
    }
    
    // Quick helper object to simulate 'path.join' in frontend
    const path = {
        join: function(...args) {
            const sep = args[0].includes('/') ? '/' : '\\';
            return args.map(arg => {
                if (arg === 'D:\\' || arg === 'W:\\' || arg === 'X:\\') return arg;
                return arg.replace(/^[\\\/]|[\\\/]$/g, ''); // strip leading/trailing slashes
            }).filter(Boolean).join(sep).replace('D:\\\\', 'D:\\').replace('W:\\\\', 'W:\\').replace('X:\\\\', 'X:\\');
        }
    };

    function formatBytes(bytes, decimals = 2) {
        if (!bytes || bytes === 0) return '0 Bytes';
        const k = 1024;
        const dm = decimals < 0 ? 0 : decimals;
        const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
    }

    function syncSidebarActive(pathStr) {
        const buttons = document.querySelectorAll('.nav-btn');
        buttons.forEach(btn => {
            const btnPath = btn.getAttribute('data-path');
            if (pathStr === btnPath || pathStr.startsWith(btnPath + pathSeparator(pathStr))) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
    }

    // Dynamic drives loading and rendering
    async function loadDrives() {
        try {
            const response = await fetch('/api/drives');
            const data = await response.json();
            if (response.ok) {
                renderDrives(data);
            } else {
                console.error("Failed to load drives:", data.error);
            }
        } catch (e) {
            console.error("Error fetching system drives:", e);
        }
    }

    function renderDrives(drives) {
        diskNavContainer.innerHTML = '';
        
        // 1. Core Workspace shortcut
        const workspaceBtn = document.createElement('button');
        workspaceBtn.className = 'nav-btn';
        workspaceBtn.id = 'btn-workspace';
        workspaceBtn.setAttribute('data-path', 'D:\\Workspace');
        workspaceBtn.innerHTML = `
            <i class="fa-solid fa-laptop-code"></i>
            <span>D: 工作基地 (Workspace)</span>
        `;
        diskNavContainer.appendChild(workspaceBtn);
        
        // 2. Add active detected drives
        drives.forEach(drive => {
            const letter = drive.letter.toUpperCase();
            
            const btn = document.createElement('button');
            btn.className = 'nav-btn';
            btn.setAttribute('data-path', drive.path);
            
            let iconClass = 'fa-solid fa-hard-drive';
            let label = `${drive.letter} ${drive.name ? drive.name : '主硬碟根目錄'}`;
            
            if (letter === 'C:') {
                iconClass = 'fa-solid fa-window-restore';
                label = `C: 系統磁碟槽 (${drive.name || '系統'})`;
            } else if (drive.type === 'network') {
                iconClass = 'fa-solid fa-server';
                label = `${drive.letter} 網路冷存區 (${drive.name || 'NAS'})`;
                if (drive.name.toLowerCase() === 'video') iconClass = 'fa-solid fa-video';
                if (drive.name.toLowerCase() === 'photo') iconClass = 'fa-solid fa-images';
            } else if (drive.type === 'removable') {
                iconClass = 'fa-solid fa-usb';
                label = `${drive.letter} 行動儲存裝置 (${drive.name || '隨身碟'})`;
            } else if (letter === 'D:') {
                iconClass = 'fa-solid fa-hard-drive';
                label = `D: 本機磁碟根目錄`;
            } else if (letter === 'E:') {
                iconClass = 'fa-solid fa-gamepad';
                label = `E: 遊戲與娛樂庫`;
            } else if (letter === 'F:') {
                iconClass = 'fa-solid fa-cloud-arrow-down';
                label = `F: 雲端同步與小遊戲`;
            }
            
            btn.innerHTML = `
                <i class="${iconClass}"></i>
                <span>${label}</span>
            `;
            diskNavContainer.appendChild(btn);
        });
        
        // Sync active UI state immediately after render
        syncSidebarActive(currentPath);
    }

    // 8. Event Listeners Setup
    
    // Wiki Editor Buttons Event Listeners
    editReadmeBtn.addEventListener('click', () => {
        enterEditMode();
    });
    
    cancelReadmeBtn.addEventListener('click', () => {
        exitEditMode();
        if (activeReadmeContent) {
            renderMarkdown(activeReadmeContent);
        } else {
            showEmptyReadmeState();
        }
    });
    
    saveReadmeBtn.addEventListener('click', () => {
        saveReadme();
    });
    
    // Top Bar "Open in Explorer"
    openExplorerBtn.addEventListener('click', () => {
        openLocalPath(currentPath);
    });

    // Advanced Search Toggle Panel
    const advSearchToggle = document.getElementById('advSearchToggle');
    const advFilterPanel = document.getElementById('advFilterPanel');
    
    if (advSearchToggle && advFilterPanel) {
        advSearchToggle.addEventListener('click', () => {
            const isHidden = advFilterPanel.style.display === 'none';
            advFilterPanel.style.display = isHidden ? 'block' : 'none';
            advSearchToggle.classList.toggle('open', isHidden);
        });
    }
    
    // Checkbox state change trigger immediate search
    const extCheckboxes = document.querySelectorAll('.ext-checkbox');
    extCheckboxes.forEach(cb => {
        cb.addEventListener('change', () => {
            const query = searchInput.value.trim();
            if (query) {
                performSearch(query);
            }
        });
    });

    // Sidebar drive buttons event delegation (robust way for dynamic elements)
    diskNavContainer.addEventListener('click', (e) => {
        const btn = e.target.closest('.nav-btn');
        if (btn) {
            const target = btn.getAttribute('data-path');
            loadDirectory(target);
        }
    });

    // Reload Markdown explanations API
    reloadBtn.addEventListener('click', async () => {
        reloadBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 重載中...';
        try {
            const response = await fetch('/api/reload', { method: 'POST' });
            const data = await response.json();
            if (response.ok) {
                alert(`重載完成！共載入 ${data.count} 筆中文說明！`);
                loadDirectory(currentPath);
            }
        } catch (e) {
            console.error('Error reloading map:', e);
        } finally {
            reloadBtn.innerHTML = '<i class="fa-solid fa-rotate"></i> 重載 Markdown 說明書';
        }
    });

    // --- Phase 3: Keyboard Shortcuts ---
    document.addEventListener('keydown', (e) => {
        // Ctrl+K / Cmd+K: Focus search box
        if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
            e.preventDefault();
            searchInput.focus();
            searchInput.select();
            return;
        }
        
        // Esc: Clear search and return to directory browsing
        if (e.key === 'Escape') {
            if (isSearching) {
                searchInput.value = '';
                loadDirectory(currentPath);
            } else if (document.activeElement === searchInput) {
                searchInput.blur();
            }
            // Also hide context menu
            hideContextMenu();
            return;
        }
        
        // Backspace: Go up one directory (only when search box is empty and not focused on textarea)
        if (e.key === 'Backspace' && document.activeElement !== searchInput && document.activeElement.tagName !== 'TEXTAREA' && document.activeElement.tagName !== 'INPUT') {
            e.preventDefault();
            const parent = currentPath.substring(0, currentPath.lastIndexOf('\\'));
            if (parent && parent.length >= 3) {
                loadDirectory(parent);
            }
            return;
        }
    });

    // --- Phase 3: Context Menu ---
    function showContextMenu(e, item) {
        if (!contextMenu) return;
        contextMenu.innerHTML = `
            <div class="ctx-item" data-action="copy-path"><i class="fa-solid fa-copy"></i> 複製完整路徑</div>
            <div class="ctx-item" data-action="copy-name"><i class="fa-solid fa-i-cursor"></i> 複製檔名</div>
            <div class="ctx-divider"></div>
            <div class="ctx-item" data-action="open-explorer"><i class="fa-solid fa-arrow-up-right-from-square"></i> 開啟檔案/資料夾</div>
            <div class="ctx-item" data-action="open-parent-folder"><i class="fa-solid fa-folder-open"></i> 開啟所在資料夾</div>
        `;
        
        contextMenu.style.display = 'block';
        contextMenu.style.left = `${e.clientX}px`;
        contextMenu.style.top = `${e.clientY}px`;
        
        // Prevent overflow off-screen
        const rect = contextMenu.getBoundingClientRect();
        if (rect.right > window.innerWidth) {
            contextMenu.style.left = `${window.innerWidth - rect.width - 8}px`;
        }
        if (rect.bottom > window.innerHeight) {
            contextMenu.style.top = `${window.innerHeight - rect.height - 8}px`;
        }
        
        contextMenu.onclick = (clickE) => {
            const action = clickE.target.closest('.ctx-item')?.getAttribute('data-action');
            if (action === 'copy-path') {
                navigator.clipboard.writeText(item.path).then(() => showToast('已複製路徑'));
            } else if (action === 'copy-name') {
                navigator.clipboard.writeText(item.name).then(() => showToast('已複製檔名'));
            } else if (action === 'open-explorer') {
                openLocalPath(item.path);
            } else if (action === 'open-parent-folder') {
                openLocalPath(item.path, 'open-parent');
            }
            hideContextMenu();
        };
    }
    
    function hideContextMenu() {
        if (contextMenu) contextMenu.style.display = 'none';
    }
    
    // Hide context menu on click anywhere else
    document.addEventListener('click', hideContextMenu);
    
    // Simple toast notification
    function showToast(message) {
        const toast = document.createElement('div');
        toast.className = 'toast-notification';
        toast.textContent = message;
        document.body.appendChild(toast);
        requestAnimationFrame(() => toast.classList.add('show'));
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 300);
        }, 1500);
    }

    // --- Phase 3: Editable Breadcrumbs ---
    breadcrumbsContainer.addEventListener('dblclick', () => {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'breadcrumb-edit-input';
        input.value = currentPath;
        breadcrumbsContainer.innerHTML = '';
        breadcrumbsContainer.appendChild(input);
        input.focus();
        input.select();
        
        const commitNavigation = () => {
            const newPath = input.value.trim();
            if (newPath && newPath !== currentPath) {
                loadDirectory(newPath);
            } else {
                buildBreadcrumbs(currentPath);
            }
        };
        
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') commitNavigation();
            if (e.key === 'Escape') buildBreadcrumbs(currentPath);
        });
        input.addEventListener('blur', commitNavigation);
    });

    // --- Phase 3: Search History Click Handler ---
    document.addEventListener('click', (e) => {
        if (e.target.classList.contains('search-history-tag')) {
            const query = e.target.getAttribute('data-query');
            searchInput.value = query;
            performSearch(query);
        }
    });

    // Startup initialization
    async function init() {
        await loadDrives();
        loadDirectory(currentPath);
        renderSearchHistory();
    }

    init();
});
