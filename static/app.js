// ==============================================================================
// 스마트 생산·재고 관리 시스템 (Universal Hybrid Engine: Backend API + Offline LocalStorage)
// ==============================================================================

// --- 1. Client Storage Service (Fallback for Netlify & Offline) ---
const STORAGE_KEY = 'smart_inventory_db';

const storageService = {
    getData() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
                    // Netlify 정적 배포 시 최신 마스터 데이터(default-data.js)가 감지되면 자동 갱신
                    if (typeof DEFAULT_INITIAL_DATA !== 'undefined' && DEFAULT_INITIAL_DATA.exported_at) {
                        const defaultExported = DEFAULT_INITIAL_DATA.exported_at || '';
                        const localExported = parsed.exported_at || '';
                        if (defaultExported > localExported) {
                            console.log('최신 마스터 데이터 배포 버전 감지: 로컬 스토리지 자동 동기화 완료');
                            this.saveData(DEFAULT_INITIAL_DATA);
                            return DEFAULT_INITIAL_DATA;
                        }
                    }
                    return parsed;
                }
            }
        } catch (e) {
            console.warn('localStorage load error:', e);
        }

        // Initialize with default initial dataset
        const initial = (typeof DEFAULT_INITIAL_DATA !== 'undefined') ? JSON.parse(JSON.stringify(DEFAULT_INITIAL_DATA)) : {
            items: [],
            transactions: [],
            boms: [],
            notices: []
        };
        this.saveData(initial);
        return initial;
    },

    saveData(data) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        } catch (e) {
            console.error('localStorage save error:', e);
        }
    },

    getItems(filter = {}) {
        const data = this.getData();
        let list = data.items || [];

        if (filter.item_type) {
            list = list.filter(i => i.item_type === filter.item_type);
        }
        if (filter.category) {
            list = list.filter(i => i.category === filter.category);
        }
        if (filter.search) {
            const q = filter.search.toLowerCase();
            list = list.filter(i => 
                (i.name && i.name.toLowerCase().includes(q)) ||
                (i.item_code && i.item_code.toLowerCase().includes(q)) ||
                (i.spec && i.spec.toLowerCase().includes(q)) ||
                (i.location && i.location.toLowerCase().includes(q)) ||
                (i.note && i.note.toLowerCase().includes(q))
            );
        }
        if (filter.low_stock_only) {
            list = list.filter(i => i.safety_stock > 0 && i.current_stock < i.safety_stock);
        }

        return list;
    },

    getItem(id) {
        const data = this.getData();
        return (data.items || []).find(i => i.id == id);
    },

    saveItem(item) {
        const data = this.getData();
        data.items = data.items || [];

        if (item.id) {
            const idx = data.items.findIndex(i => i.id == item.id);
            if (idx !== -1) {
                data.items[idx] = { ...data.items[idx], ...item };
            }
        } else {
            const maxId = data.items.reduce((max, i) => Math.max(max, i.id || 0), 0);
            item.id = maxId + 1;
            if (!item.item_code) {
                const prefix = item.item_type === 'product' ? 'PRD' : 'PRT';
                item.item_code = `${prefix}-${String(item.id).padStart(4, '0')}`;
            }
            item.created_at = new Date().toISOString().replace('T', ' ').substring(0, 19);
            data.items.push(item);
        }
        this.saveData(data);
        return item;
    },

    saveItemsBulk(itemsList) {
        const data = this.getData();
        data.items = data.items || [];
        data.transactions = data.transactions || [];
        let maxId = data.items.reduce((max, i) => Math.max(max, i.id || 0), 0);
        let maxTxId = data.transactions.reduce((max, t) => Math.max(max, t.id || 0), 0);
        const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 19);

        let addedCount = 0;
        itemsList.forEach(item => {
            if (!item || !item.name) return;
            maxId++;
            const newItem = {
                id: maxId,
                name: String(item.name).trim(),
                item_type: item.item_type === 'product' ? 'product' : 'part',
                item_code: item.item_code ? String(item.item_code).trim() : `${item.item_type === 'product' ? 'PRD' : 'PRT'}-${String(maxId).padStart(4, '0')}`,
                category: item.category ? String(item.category).trim() : (item.item_type === 'product' ? '완제품' : '원자재'),
                spec: item.spec ? String(item.spec).trim() : '',
                unit: item.unit ? String(item.unit).trim() : 'EA',
                location: item.location ? String(item.location).trim() : '',
                unit_price: parseInt(item.unit_price) || 0,
                current_stock: parseInt(item.current_stock) || 0,
                safety_stock: parseInt(item.safety_stock) || 0,
                note: item.note ? String(item.note).trim() : '',
                created_at: nowStr
            };
            data.items.push(newItem);

            // Record initial stock transaction if stock > 0
            if (newItem.current_stock > 0) {
                maxTxId++;
                data.transactions.unshift({
                    id: maxTxId,
                    item_id: newItem.id,
                    tx_type: 'in',
                    sub_type: '초기재고',
                    quantity: newItem.current_stock,
                    unit_price: newItem.unit_price,
                    worker: '엑셀일괄등록',
                    company_name: '초기등록',
                    timestamp: nowStr,
                    note: '엑셀 일괄 등록 시 초기 재고 설정'
                });
            }
            addedCount++;
        });

        this.saveData(data);
        return { total: itemsList.length, success: addedCount, failed: itemsList.length - addedCount };
    },

    deleteItem(id) {
        const data = this.getData();
        data.items = (data.items || []).filter(i => i.id != id);
        data.transactions = (data.transactions || []).filter(t => t.item_id != id);
        data.boms = (data.boms || []).filter(b => b.product_id != id && b.part_id != id);
        this.saveData(data);
    },

    deleteItemsBulk(ids) {
        const idSet = new Set((ids || []).map(id => Number(id)));
        const data = this.getData();
        const prevCount = (data.items || []).length;
        data.items = (data.items || []).filter(i => !idSet.has(Number(i.id)));
        data.transactions = (data.transactions || []).filter(t => !idSet.has(Number(t.item_id)));
        data.boms = (data.boms || []).filter(b => !idSet.has(Number(b.product_id)) && !idSet.has(Number(b.part_id)));
        this.saveData(data);
        const deletedCount = prevCount - data.items.length;
        return { deleted: deletedCount, message: `${deletedCount}개 품목과 관련 데이터가 삭제되었습니다.` };
    },

    getTransactions(filter = {}) {
        const data = this.getData();
        let list = (data.transactions || []).map(t => {
            const item = data.items.find(i => i.id == t.item_id) || {};
            return {
                ...t,
                item_code: item.item_code || `ITM-${t.item_id}`,
                item_name: item.name || '미등록품목',
                item_type: item.item_type || 'part',
                item_spec: item.spec || '',
                unit: item.unit || 'EA'
            };
        });

        if (filter.tx_type) list = list.filter(t => t.tx_type === filter.tx_type);
        if (filter.item_type) list = list.filter(t => t.item_type === filter.item_type);
        if (filter.start_date) list = list.filter(t => t.timestamp >= filter.start_date);
        if (filter.end_date) list = list.filter(t => t.timestamp <= filter.end_date + ' 23:59:59');
        if (filter.search) {
            const q = filter.search.toLowerCase();
            list = list.filter(t => 
                (t.item_name && t.item_name.toLowerCase().includes(q)) ||
                (t.item_code && t.item_code.toLowerCase().includes(q)) ||
                (t.lot_number && t.lot_number.toLowerCase().includes(q)) ||
                (t.company_name && t.company_name.toLowerCase().includes(q)) ||
                (t.worker && t.worker.toLowerCase().includes(q)) ||
                (t.note && t.note.toLowerCase().includes(q))
            );
        }

        list.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
        return list;
    },

    addTransaction(tx) {
        const data = this.getData();
        data.transactions = data.transactions || [];
        const item = data.items.find(i => i.id == tx.item_id);
        if (!item) throw new Error('품목을 찾을 수 없습니다.');

        if (tx.tx_type === 'out' && item.current_stock < tx.quantity) {
            throw new Error(`출고 수량(${tx.quantity})이 현재고(${item.current_stock})를 초과합니다.`);
        }

        const maxId = data.transactions.reduce((max, t) => Math.max(max, t.id || 0), 0);
        tx.id = maxId + 1;
        tx.timestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);

        // Adjust stock
        if (tx.tx_type === 'in') {
            item.current_stock += tx.quantity;
        } else {
            item.current_stock -= tx.quantity;
        }

        data.transactions.unshift(tx);
        this.saveData(data);
        return tx;
    },

    updateTransaction(id, updateData) {
        const data = this.getData();
        const tx = (data.transactions || []).find(t => t.id == id);
        if (!tx) throw new Error('거래 이력을 찾을 수 없습니다.');
        const item = data.items.find(i => i.id == tx.item_id);
        if (!item) throw new Error('연결된 품목이 없습니다.');

        const oldQty = tx.quantity;
        const newQty = updateData.quantity;

        // Rollback old stock & apply new stock
        if (tx.tx_type === 'in') {
            item.current_stock = item.current_stock - oldQty + newQty;
        } else {
            item.current_stock = item.current_stock + oldQty - newQty;
            if (item.current_stock < 0) throw new Error('수정 시 재고가 음수가 됩니다.');
        }

        Object.assign(tx, updateData);
        this.saveData(data);
        return tx;
    },

    deleteTransaction(id) {
        const data = this.getData();
        const txIdx = (data.transactions || []).findIndex(t => t.id == id);
        if (txIdx === -1) throw new Error('이력을 찾을 수 없습니다.');
        const tx = data.transactions[txIdx];
        const item = data.items.find(i => i.id == tx.item_id);

        if (item) {
            // Rollback stock
            if (tx.tx_type === 'in') {
                item.current_stock -= tx.quantity;
            } else {
                item.current_stock += tx.quantity;
            }
        }

        data.transactions.splice(txIdx, 1);
        this.saveData(data);
    },

    getBOM(productId) {
        const data = this.getData();
        const boms = (data.boms || []).filter(b => b.product_id == productId);
        return boms.map(b => {
            const part = data.items.find(i => i.id == b.part_id) || {};
            return {
                id: b.id,
                product_id: b.product_id,
                part_id: b.part_id,
                part_code: part.item_code || `PRT-${b.part_id}`,
                part_name: part.name || '알수없는부품',
                spec: part.spec || '-',
                unit: part.unit || 'EA',
                current_stock: part.current_stock || 0,
                quantity_required: b.quantity_required
            };
        });
    },

    saveBOM(productId, parts) {
        const data = this.getData();
        data.boms = (data.boms || []).filter(b => b.product_id != productId);
        let maxId = data.boms.reduce((max, b) => Math.max(max, b.id || 0), 0);

        parts.forEach(p => {
            maxId++;
            data.boms.push({
                id: maxId,
                product_id: productId,
                part_id: p.part_id,
                quantity_required: p.quantity_required
            });
        });
        this.saveData(data);
    },

    executeProduction(productId, quantity, lotNumber, worker, note) {
        const data = this.getData();
        const product = data.items.find(i => i.id == productId);
        if (!product) throw new Error('완제품을 찾을 수 없습니다.');

        const boms = (data.boms || []).filter(b => b.product_id == productId);
        if (boms.length === 0) throw new Error('BOM(부품 구성)이 설정되지 않았습니다.');

        // 1. Verify all parts stock
        boms.forEach(b => {
            const part = data.items.find(i => i.id == b.part_id);
            const needed = b.quantity_required * quantity;
            if (!part || part.current_stock < needed) {
                const partName = part ? part.name : `부품ID:${b.part_id}`;
                throw new Error(`부품 [${partName}]의 재고가 부족합니다. (필요: ${needed}, 현재: ${part ? part.current_stock : 0})`);
            }
        });

        const autoLot = lotNumber || `LOT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(Math.random()*900+100)}`;
        const ts = new Date().toISOString().replace('T', ' ').substring(0, 19);
        let maxTxId = (data.transactions || []).reduce((max, t) => Math.max(max, t.id || 0), 0);

        // 2. Deduct parts
        boms.forEach(b => {
            const part = data.items.find(i => i.id == b.part_id);
            const deductQty = b.quantity_required * quantity;
            part.current_stock -= deductQty;
            maxTxId++;
            data.transactions.unshift({
                id: maxTxId,
                item_id: part.id,
                tx_type: 'out',
                sub_type: '생산투입출고',
                quantity: deductQty,
                unit_price: part.unit_price || 0,
                lot_number: autoLot,
                company_name: '사내 생산라인',
                worker: worker || '생산담당자',
                timestamp: ts,
                note: `[${product.name}] ${quantity}개 생산 조립 소모`
            });
        });

        // 3. Increment product
        product.current_stock += quantity;
        maxTxId++;
        data.transactions.unshift({
            id: maxTxId,
            item_id: product.id,
            tx_type: 'in',
            sub_type: '생산완료입고',
            quantity: quantity,
            unit_price: product.unit_price || 0,
            lot_number: autoLot,
            company_name: '사내 완제품실',
            worker: worker || '생산담당자',
            timestamp: ts,
            note: note || `BOM 자동 조립 생산 완료 (소요 부품 ${boms.length}종 차감)`
        });

        this.saveData(data);
        return {
            message: `완제품 [${product.name}] ${quantity}개 생산이 성공적으로 완료되었습니다.`,
            lot_number: autoLot
        };
    },

    getDashboardStats() {
        const data = this.getData();
        const items = data.items || [];
        const txs = data.transactions || [];

        const totalItems = items.length;
        const totalParts = items.filter(i => i.item_type === 'part').length;
        const totalProducts = items.filter(i => i.item_type === 'product').length;

        const totalStockQty = items.reduce((sum, i) => sum + (i.current_stock || 0), 0);
        const partsStockQty = items.filter(i => i.item_type === 'part').reduce((sum, i) => sum + (i.current_stock || 0), 0);
        const productsStockQty = items.filter(i => i.item_type === 'product').reduce((sum, i) => sum + (i.current_stock || 0), 0);
        const totalStockValue = items.reduce((sum, i) => sum + ((i.current_stock || 0) * (i.unit_price || 0)), 0);

        const todayStr = new Date().toISOString().slice(0, 10);
        const curMonthStr = todayStr.slice(0, 7);

        let todayIn = 0, todayOut = 0, monthIn = 0, monthOut = 0;
        txs.forEach(t => {
            const dateStr = (t.timestamp || '').slice(0, 10);
            if (dateStr === todayStr) {
                if (t.tx_type === 'in') todayIn += t.quantity;
                else todayOut += t.quantity;
            }
            if (dateStr.startsWith(curMonthStr)) {
                if (t.tx_type === 'in') monthIn += t.quantity;
                else monthOut += t.quantity;
            }
        });

        const lowStockAlerts = items.filter(i => i.safety_stock > 0 && i.current_stock < i.safety_stock).map(i => ({
            id: i.id,
            name: i.name,
            item_code: i.item_code,
            item_type: i.item_type,
            spec: i.spec || '-',
            unit: i.unit || 'EA',
            current_stock: i.current_stock,
            safety_stock: i.safety_stock,
            shortage: i.safety_stock - i.current_stock
        }));

        const outOfStockCount = items.filter(i => i.current_stock === 0).length;

        // Daily trend for past 7 days
        const dailyTrend = [];
        for (let d = 6; d >= 0; d--) {
            const dt = new Date();
            dt.setDate(dt.getDate() - d);
            const dtStr = dt.toISOString().slice(0, 10);
            let inQ = 0, outQ = 0;
            txs.forEach(t => {
                if ((t.timestamp || '').slice(0, 10) === dtStr) {
                    if (t.tx_type === 'in') inQ += t.quantity;
                    else outQ += t.quantity;
                }
            });
            dailyTrend.push({ date: dtStr.slice(5), in_qty: inQ, out_qty: outQ });
        }

        // Category distribution
        const catDist = {};
        items.forEach(i => {
            const c = i.category || '기타';
            catDist[c] = (catDist[c] || 0) + (i.current_stock || 0);
        });

        return {
            total_items: totalItems,
            total_parts: totalParts,
            total_products: totalProducts,
            total_stock_quantity: totalStockQty,
            parts_stock_quantity: partsStockQty,
            products_stock_quantity: productsStockQty,
            total_stock_value: totalStockValue,
            today_in: todayIn,
            today_out: todayOut,
            month_in: monthIn,
            month_out: monthOut,
            low_stock_alerts: lowStockAlerts,
            out_of_stock_count: outOfStockCount,
            daily_trend: dailyTrend,
            categories_distribution: catDist
        };
    },

    getMonthlyStats(year = 2026) {
        const data = this.getData();
        const txs = data.transactions || [];
        const items = data.items || [];
        const itemMap = {};
        items.forEach(i => itemMap[i.id] = i);

        const stats = {};
        txs.forEach(t => {
            if (!t.timestamp || !t.timestamp.startsWith(String(year))) return;
            const month = t.timestamp.slice(0, 7);
            const item = itemMap[t.item_id];
            if (!item) return;

            const key = `${month}_${t.item_id}`;
            if (!stats[key]) {
                stats[key] = {
                    month: month,
                    item_id: item.id,
                    item_code: item.item_code || `ITM-${item.id}`,
                    item_name: item.name,
                    item_type: item.item_type,
                    spec: item.spec || '-',
                    unit: item.unit || 'EA',
                    total_in: 0,
                    total_out: 0,
                    current_stock: item.current_stock
                };
            }
            if (t.tx_type === 'in') stats[key].total_in += t.quantity;
            else stats[key].total_out += t.quantity;
        });

        const list = Object.values(stats);
        list.sort((a, b) => b.month.localeCompare(a.month) || a.item_name.localeCompare(b.item_name));
        return list;
    },

    getNotices() {
        const data = this.getData();
        return data.notices || [];
    },

    addNotice(content) {
        const data = this.getData();
        data.notices = data.notices || [];
        const maxId = data.notices.reduce((max, n) => Math.max(max, n.id || 0), 0);
        const notice = {
            id: maxId + 1,
            content: content,
            is_resolved: 0,
            created_at: new Date().toISOString().replace('T', ' ').substring(0, 16)
        };
        data.notices.unshift(notice);
        this.saveData(data);
        return notice;
    },

    toggleNotice(id) {
        const data = this.getData();
        const notice = (data.notices || []).find(n => n.id == id);
        if (notice) {
            notice.is_resolved = notice.is_resolved ? 0 : 1;
            this.saveData(data);
        }
    },

    deleteNotice(id) {
        const data = this.getData();
        data.notices = (data.notices || []).filter(n => n.id != id);
        this.saveData(data);
    },

    exportFullBackup() {
        const data = this.getData();
        return {
            version: '1.0',
            system: 'Smart Inventory Management System',
            exported_at: new Date().toISOString().replace('T', ' ').substring(0, 19),
            counts: {
                items: (data.items || []).length,
                transactions: (data.transactions || []).length,
                boms: (data.boms || []).length,
                notices: (data.notices || []).length
            },
            items: data.items || [],
            transactions: data.transactions || [],
            boms: data.boms || [],
            notices: data.notices || []
        };
    },

    importFullBackup(backupData, mode = 'overwrite') {
        if (!backupData || !Array.isArray(backupData.items)) {
            throw new Error('유효하지 않은 백업 데이터입니다.');
        }

        if (mode === 'overwrite') {
            this.saveData({
                items: backupData.items || [],
                transactions: backupData.transactions || [],
                boms: backupData.boms || [],
                notices: backupData.notices || []
            });
            return {
                message: `전체 데이터 복원 완료: 품목 ${(backupData.items || []).length}건, 입출고 ${(backupData.transactions || []).length}건, BOM ${(backupData.boms || []).length}건`,
                counts: backupData.counts
            };
        } else {
            // Merge mode
            const current = this.getData();
            const currentItems = current.items || [];
            let addedItems = 0;

            (backupData.items || []).forEach(newItem => {
                const exists = currentItems.find(i => (i.item_code && i.item_code === newItem.item_code) || (i.name === newItem.name && i.spec === newItem.spec));
                if (!exists) {
                    currentItems.push(newItem);
                    addedItems++;
                }
            });

            const mergedTx = [...(current.transactions || []), ...(backupData.transactions || [])];
            const mergedBoms = [...(current.boms || []), ...(backupData.boms || [])];
            const mergedNotices = [...(current.notices || []), ...(backupData.notices || [])];

            current.items = currentItems;
            current.transactions = mergedTx;
            current.boms = mergedBoms;
            current.notices = mergedNotices;

            this.saveData(current);
            return {
                message: `데이터 병합 완료: 신규 품목 ${addedItems}건 추가됨`
            };
        }
    }
};

// --- 2. Smart Hybrid Network Fetcher ---
// Tries backend API first; falls back seamlessly to storageService if backend is offline/Netlify
async function apiRequest(url, options = {}) {
    try {
        const res = await fetch(url, options);
        const contentType = res.headers.get('content-type') || '';
        // If backend returned valid JSON
        if (res.ok && contentType.includes('application/json')) {
            const data = await res.json();
            return { fromBackend: true, data: data };
        }
    } catch (e) {
        // Backend is offline or running on static hosting (Netlify)
    }

    // Fallback: Resolve via Client storageService
    return { fromBackend: false, data: resolveOfflineApi(url, options) };
}

function resolveOfflineApi(url, options = {}) {
    const u = new URL(url, window.location.origin);
    const path = u.pathname;
    const method = options.method ? options.method.toUpperCase() : 'GET';
    const params = Object.fromEntries(u.searchParams.entries());

    if (path === '/api/dashboard') {
        return storageService.getDashboardStats();
    }
    if (path === '/api/items') {
        if (method === 'GET') {
            return storageService.getItems(params);
        }
        if (method === 'POST') {
            const body = JSON.parse(options.body);
            return storageService.saveItem(body);
        }
    }
    if (path === '/api/items/bulk' && method === 'POST') {
        const body = JSON.parse(options.body);
        return storageService.saveItemsBulk(body);
    }
    if (path === '/api/items/bulk-delete' && method === 'POST') {
        const body = JSON.parse(options.body);
        return storageService.deleteItemsBulk(body.ids || []);
    }
    if (path.startsWith('/api/items/')) {
        const id = path.split('/')[3];
        if (method === 'GET') return storageService.getItem(id);
        if (method === 'PUT') {
            const body = JSON.parse(options.body);
            return storageService.saveItem({ ...body, id: id });
        }
        if (method === 'DELETE') {
            storageService.deleteItem(id);
            return { message: '삭제 완료' };
        }
    }
    if (path === '/api/transactions' || path === '/api/transactions/recent') {
        if (method === 'GET') return storageService.getTransactions(params);
        if (method === 'POST') {
            const body = JSON.parse(options.body);
            return storageService.addTransaction(body);
        }
    }
    if (path.startsWith('/api/transactions/')) {
        const id = path.split('/')[3];
        if (method === 'PUT') {
            const body = JSON.parse(options.body);
            return storageService.updateTransaction(id, body);
        }
        if (method === 'DELETE') {
            storageService.deleteTransaction(id);
            return { message: '삭제 완료' };
        }
    }
    if (path.startsWith('/api/bom/')) {
        const productId = path.split('/')[3];
        return storageService.getBOM(productId);
    }
    if (path === '/api/bom' && method === 'POST') {
        const body = JSON.parse(options.body);
        storageService.saveBOM(body.product_id, body.parts);
        return { message: 'BOM 저장 완료' };
    }
    if (path === '/api/production' && method === 'POST') {
        const body = JSON.parse(options.body);
        return storageService.executeProduction(body.product_id, body.quantity, body.lot_number, body.worker, body.note);
    }
    if (path === '/api/statistics/monthly') {
        return storageService.getMonthlyStats(parseInt(params.year) || 2026);
    }
    if (path === '/api/notices') {
        if (method === 'GET') return storageService.getNotices();
        if (method === 'POST') {
            const body = JSON.parse(options.body);
            return storageService.addNotice(body.content);
        }
    }
    if (path.includes('/notices/') && path.endsWith('/toggle')) {
        const id = path.split('/')[3];
        storageService.toggleNotice(id);
        return { message: '상태 변경 완료' };
    }
    if (path.startsWith('/api/notices/') && method === 'DELETE') {
        const id = path.split('/')[3];
        storageService.deleteNotice(id);
        return { message: '삭제 완료' };
    }
    if (path === '/api/backup/export') {
        return storageService.exportFullBackup();
    }
    if (path === '/api/backup/import' && method === 'POST') {
        const body = JSON.parse(options.body);
        return storageService.importFullBackup(body.data, body.mode);
    }
    if (path === '/api/system/network-info') {
        return { ip: '127.0.0.1', port: 8000, url: window.location.href };
    }

    return {};
}

// --- 3. UI Application Logic ---

let cachedItems = [];
let cachedTransactions = [];
let currentActiveTab = 'dashboard';
let currentItemTypeFilter = '';
let currentLowStockOnly = false;
let selectedBOMProductId = null;
let currentBOMData = [];
let html5QrScanner = null;

let trendChart = null;
let distributionChart = null;

// Initialization
document.addEventListener('DOMContentLoaded', () => {
    initClock();
    preloadItemOptions();
    switchTab('dashboard');
});

function initClock() {
    const updateTime = () => {
        const now = new Date();
        const clockEl = document.getElementById('server-clock');
        if (clockEl) {
            clockEl.innerText = now.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        }
    };
    updateTime();
    setInterval(updateTime, 1000);
}

function toggleMobileSidebar() {
    const sidebar = document.getElementById('main-sidebar');
    const backdrop = document.getElementById('mobile-sidebar-backdrop');
    if (sidebar && backdrop) {
        sidebar.classList.toggle('-translate-x-full');
        backdrop.classList.toggle('hidden');
    }
}

function switchTab(tabId) {
    currentActiveTab = tabId;

    document.querySelectorAll('#main-sidebar nav button').forEach(btn => {
        btn.classList.remove('bg-brand-600', 'text-white', 'shadow-sm');
        btn.classList.add('text-slate-300', 'hover:bg-slate-800');
        const icon = btn.querySelector('i');
        if (icon) icon.classList.remove('text-teal-300');
    });

    const activeBtn = document.getElementById(`btn-${tabId}`);
    if (activeBtn) {
        activeBtn.classList.remove('text-slate-300', 'hover:bg-slate-800');
        activeBtn.classList.add('bg-brand-600', 'text-white', 'shadow-sm');
        const icon = activeBtn.querySelector('i');
        if (icon) icon.classList.add('text-teal-300');
    }

    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    const targetContent = document.getElementById(`tab-${tabId}`);
    if (targetContent) targetContent.classList.add('active');

    const titles = {
        'dashboard': '대시보드',
        'items': '품목 관리 (생산 부품 및 완제품)',
        'transactions': '입출고 관리 및 수불부',
        'production': '생산 관리 & BOM 조립',
        'monthly': '월별 집계 통계 및 보고서'
    };
    const titleEl = document.getElementById('page-title');
    if (titleEl) titleEl.innerText = titles[tabId] || '재고 관리 시스템';

    const sidebar = document.getElementById('main-sidebar');
    if (sidebar && !sidebar.classList.contains('-translate-x-full') && window.innerWidth < 1024) {
        toggleMobileSidebar();
    }

    if (tabId === 'dashboard') loadDashboard();
    if (tabId === 'items') loadItems();
    if (tabId === 'transactions') loadTransactions();
    if (tabId === 'production') loadProductionTab();
    if (tabId === 'monthly') loadMonthlyStats();
}

function refreshCurrentTab() {
    preloadItemOptions();
    switchTab(currentActiveTab);
}

function openModal(id) {
    const modal = document.getElementById(id);
    if (modal) {
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }
}

function closeModal(id) {
    const modal = document.getElementById(id);
    if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }
}

// ==============================================================================
// 1. 대시보드
// ==============================================================================

async function loadDashboard() {
    try {
        const { data } = await apiRequest('/api/dashboard');

        document.getElementById('dash-total-items').innerText = (data.total_items || 0).toLocaleString();
        document.getElementById('dash-total-parts').innerText = (data.total_parts || 0).toLocaleString();
        document.getElementById('dash-total-products').innerText = (data.total_products || 0).toLocaleString();

        document.getElementById('dash-total-stock').innerText = (data.total_stock_quantity || 0).toLocaleString() + ' EA';
        document.getElementById('dash-parts-stock').innerText = (data.parts_stock_quantity || 0).toLocaleString();
        document.getElementById('dash-products-stock').innerText = (data.products_stock_quantity || 0).toLocaleString();
        document.getElementById('dash-stock-value').innerText = '₩' + (data.total_stock_value || 0).toLocaleString();

        document.getElementById('dash-today-in').innerText = (data.today_in || 0).toLocaleString();
        document.getElementById('dash-today-out').innerText = (data.today_out || 0).toLocaleString();
        document.getElementById('dash-month-in').innerText = (data.month_in || 0).toLocaleString();
        document.getElementById('dash-month-out').innerText = (data.month_out || 0).toLocaleString();

        const alertCount = (data.low_stock_alerts || []).length;
        document.getElementById('dash-alert-count').innerText = alertCount.toLocaleString() + '건';
        document.getElementById('dash-out-of-stock-label').innerText = `결품 품목: ${data.out_of_stock_count || 0}건`;
        document.getElementById('low-stock-badge-count').innerText = alertCount + '건';

        const sidebarBadge = document.getElementById('sidebar-alert-badge');
        if (sidebarBadge) {
            if (alertCount > 0) {
                sidebarBadge.innerText = alertCount;
                sidebarBadge.classList.remove('hidden');
            } else {
                sidebarBadge.classList.add('hidden');
            }
        }

        renderTrendChart(data.daily_trend || []);
        renderDistributionChart(data.categories_distribution || {}, data.total_parts, data.total_products);
        renderLowStockAlerts(data.low_stock_alerts || []);
        loadRecentTransactions();
        loadNotices();

    } catch (err) {
        console.error('loadDashboard error:', err);
    }
}

function renderTrendChart(dailyTrend) {
    const ctx = document.getElementById('chart-daily-trend');
    if (!ctx) return;

    const labels = dailyTrend.map(d => d.date);
    const inData = dailyTrend.map(d => d.in_qty);
    const outData = dailyTrend.map(d => d.out_qty);

    if (trendChart) trendChart.destroy();

    trendChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [
                {
                    label: '입고 수량',
                    data: inData,
                    backgroundColor: 'rgba(2, 132, 199, 0.85)',
                    borderRadius: 6,
                    borderSkipped: false,
                },
                {
                    label: '출고 수량',
                    data: outData,
                    backgroundColor: 'rgba(225, 29, 72, 0.85)',
                    borderRadius: 6,
                    borderSkipped: false,
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'top',
                    labels: { boxWidth: 12, font: { family: 'Pretendard', size: 11, weight: '500' } }
                }
            },
            scales: {
                x: { grid: { display: false }, ticks: { font: { family: 'Pretendard', size: 11 } } },
                y: { beginAtZero: true, grid: { color: '#f1f5f9' }, ticks: { font: { family: 'Pretendard', size: 11 } } }
            }
        }
    });
}

function renderDistributionChart(catDist, totalParts, totalProducts) {
    const ctx = document.getElementById('chart-distribution');
    if (!ctx) return;

    if (distributionChart) distributionChart.destroy();

    const labels = Object.keys(catDist).length > 0 ? Object.keys(catDist) : ['생산 부품', '완제품'];
    const dataValues = Object.keys(catDist).length > 0 ? Object.values(catDist) : [totalParts || 0, totalProducts || 0];

    const colors = ['#0d9488', '#6366f1', '#f59e0b', '#3b82f6', '#ec4899', '#8b5cf6'];

    distributionChart = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: labels,
            datasets: [{
                data: dataValues,
                backgroundColor: colors.slice(0, labels.length),
                borderWidth: 2,
                borderColor: '#ffffff'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom', labels: { boxWidth: 10, font: { family: 'Pretendard', size: 11 } } }
            },
            cutout: '68%'
        }
    });
}

function renderLowStockAlerts(alerts) {
    const container = document.getElementById('dash-low-stock-container');
    if (!container) return;

    if (alerts.length === 0) {
        container.innerHTML = `
            <div class="text-center py-12 text-slate-400 text-xs">
                <i class="fa-solid fa-circle-check text-emerald-500 text-3xl mb-2 block"></i>
                현재 모든 품목의 재고가 안전하게 유지되고 있습니다.
            </div>
        `;
        return;
    }

    let html = '';
    alerts.forEach(item => {
        const isOutOfStock = item.current_stock === 0;
        const ratio = Math.min(100, Math.round((item.current_stock / (item.safety_stock || 1)) * 100));

        html += `
            <div class="p-3 rounded-xl border ${isOutOfStock ? 'border-rose-200 bg-rose-50/50' : 'border-amber-200 bg-amber-50/30'} flex items-center justify-between hover:shadow-xs transition-shadow">
                <div class="flex-1 min-w-0 pr-3">
                    <div class="flex items-center space-x-1.5 mb-1">
                        <span class="text-[10px] font-bold px-1.5 py-0.5 rounded ${item.item_type === 'product' ? 'bg-emerald-100 text-emerald-700' : 'bg-indigo-100 text-indigo-700'}">
                            ${item.item_type === 'product' ? '완제품' : '부품'}
                        </span>
                        <span class="text-xs font-bold text-slate-800 truncate">${item.name}</span>
                    </div>
                    <div class="text-[11px] text-slate-500 flex items-center space-x-2">
                        <span>규격: ${item.spec}</span>
                        <span>|</span>
                        <span>안전: ${item.safety_stock}${item.unit}</span>
                        <span>|</span>
                        <span class="${isOutOfStock ? 'text-rose-600 font-bold' : 'text-amber-700 font-semibold'}">현재: ${item.current_stock}${item.unit}</span>
                    </div>
                    <div class="w-full bg-slate-200 h-1.5 rounded-full mt-2 overflow-hidden">
                        <div class="${isOutOfStock ? 'bg-rose-500' : 'bg-amber-500'} h-full rounded-full" style="width: ${ratio}%"></div>
                    </div>
                </div>
                <div class="flex flex-col items-end space-y-1">
                    <span class="text-[10px] font-bold text-rose-600">${item.shortage}${item.unit} 부족</span>
                    <button onclick="openInboundModal(${item.id})" class="px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-[11px] font-semibold transition-all shadow-xs active:scale-95">
                        즉시 입고
                    </button>
                </div>
            </div>
        `;
    });

    container.innerHTML = html;
}

async function loadRecentTransactions() {
    const container = document.getElementById('dash-recent-tx-container');
    if (!container) return;

    try {
        const { data: txs } = await apiRequest('/api/transactions/recent');

        if (!txs || txs.length === 0) {
            container.innerHTML = `<div class="text-center py-10 text-slate-400 text-xs">최근 입출고 내역이 없습니다.</div>`;
            return;
        }

        let html = '';
        (txs.slice(0, 8)).forEach(tx => {
            const isIn = tx.tx_type === 'in';
            html += `
                <div class="p-2.5 rounded-xl border border-slate-100 bg-white hover:bg-slate-50/80 flex items-center justify-between transition-colors">
                    <div class="flex items-center space-x-2.5 min-w-0">
                        <div class="w-8 h-8 rounded-lg ${isIn ? 'bg-sky-100 text-sky-700' : 'bg-rose-100 text-rose-700'} flex items-center justify-center text-xs font-bold flex-shrink-0">
                            <i class="fa-solid ${isIn ? 'fa-arrow-down' : 'fa-arrow-up'}"></i>
                        </div>
                        <div class="min-w-0">
                            <div class="flex items-center space-x-1.5">
                                <span class="text-xs font-bold text-slate-800 truncate">${tx.item_name}</span>
                                <span class="text-[10px] text-slate-400 font-mono">${tx.item_code}</span>
                            </div>
                            <p class="text-[11px] text-slate-500 truncate">${tx.sub_type || (isIn ? '입고' : '출고')} · ${tx.worker || '담당자미지정'} · ${(tx.timestamp || '').substring(5, 16)}</p>
                        </div>
                    </div>
                    <div class="text-right flex-shrink-0">
                        <span class="text-xs font-extrabold ${isIn ? 'text-sky-700' : 'text-rose-700'}">${isIn ? '+' : '-'}${tx.quantity.toLocaleString()} ${tx.unit}</span>
                    </div>
                </div>
            `;
        });
        container.innerHTML = html;
    } catch (err) {
        console.error('loadRecentTransactions error:', err);
    }
}

async function loadNotices() {
    const container = document.getElementById('dash-notices-container');
    if (!container) return;

    try {
        const { data: notices } = await apiRequest('/api/notices');

        if (!notices || notices.length === 0) {
            container.innerHTML = `<div class="text-center py-10 text-slate-400 text-xs">등록된 현장 공지 및 메모가 없습니다.</div>`;
            return;
        }

        let html = '';
        notices.forEach(n => {
            const isResolved = n.is_resolved === 1;
            html += `
                <div class="p-2.5 rounded-xl border ${isResolved ? 'bg-slate-50 border-slate-200 opacity-60' : 'bg-teal-50/40 border-teal-100'} flex items-start justify-between space-x-2 transition-all">
                    <div class="flex items-start space-x-2 flex-1 min-w-0">
                        <input type="checkbox" ${isResolved ? 'checked' : ''} onchange="toggleNotice(${n.id})" class="mt-0.5 rounded text-teal-600 focus:ring-teal-500 cursor-pointer">
                        <div class="min-w-0">
                            <p class="text-xs font-medium ${isResolved ? 'line-through text-slate-400' : 'text-slate-800'} break-words">${n.content}</p>
                            <span class="text-[10px] text-slate-400">${n.created_at}</span>
                        </div>
                    </div>
                    <button onclick="deleteNotice(${n.id})" class="text-slate-400 hover:text-rose-600 text-xs p-1">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </div>
            `;
        });
        container.innerHTML = html;
    } catch (err) {
        console.error('loadNotices error:', err);
    }
}

async function addNoticePrompt() {
    const { value: text } = await Swal.fire({
        title: '새 현장 메모 / 공지사항 등록',
        input: 'textarea',
        inputPlaceholder: '현장에 공유할 작업 지시 또는 메모 내용을 입력하세요...',
        showCancelButton: true,
        confirmButtonText: '등록',
        cancelButtonText: '취소',
        confirmButtonColor: '#0d9488'
    });

    if (text && text.trim()) {
        await apiRequest('/api/notices', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: text.trim() })
        });
        loadNotices();
    }
}

async function toggleNotice(id) {
    await apiRequest(`/api/notices/${id}/toggle`, { method: 'PUT' });
    loadNotices();
}

async function deleteNotice(id) {
    await apiRequest(`/api/notices/${id}`, { method: 'DELETE' });
    loadNotices();
}

function filterLowStockView() {
    switchTab('items');
    currentLowStockOnly = true;
    updateItemFilterUI();
    loadItems();
}

// ==============================================================================
// 2. 품목 관리
// ==============================================================================

let selectedItemIds = new Set();

function updateItemSelectionUI() {
    const btn = document.getElementById('bulk-delete-items-btn');
    const label = document.getElementById('bulk-delete-items-label');
    const selectAllCheckbox = document.getElementById('select-all-items');
    const count = selectedItemIds.size;

    if (btn && label) {
        if (count > 0) {
            btn.disabled = false;
            btn.className = 'px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold shadow-xs flex items-center space-x-1.5 transition-all cursor-pointer';
            label.innerText = `선택 삭제 (${count}건)`;
        } else {
            btn.disabled = true;
            btn.className = 'px-3.5 py-2 bg-rose-50 text-rose-400 border border-rose-200 rounded-xl text-xs font-semibold flex items-center space-x-1.5 transition-all cursor-not-allowed';
            label.innerText = '선택 삭제';
        }
    }

    if (selectAllCheckbox) {
        const totalVisible = cachedItems.length;
        if (totalVisible === 0 || count === 0) {
            selectAllCheckbox.checked = false;
            selectAllCheckbox.indeterminate = false;
        } else if (count >= totalVisible && cachedItems.every(i => selectedItemIds.has(Number(i.id)))) {
            selectAllCheckbox.checked = true;
            selectAllCheckbox.indeterminate = false;
        } else {
            selectAllCheckbox.checked = false;
            selectAllCheckbox.indeterminate = true;
        }
    }
}

function toggleItemSelection(id, checked) {
    const numId = Number(id);
    if (checked) {
        selectedItemIds.add(numId);
    } else {
        selectedItemIds.delete(numId);
    }
    const row = document.getElementById(`item-row-${numId}`);
    if (row) {
        row.classList.toggle('bg-rose-50/40', checked);
    }
    updateItemSelectionUI();
}

function toggleSelectAllItems(checked) {
    if (checked) {
        cachedItems.forEach(item => selectedItemIds.add(Number(item.id)));
    } else {
        selectedItemIds.clear();
    }
    document.querySelectorAll('.item-row-checkbox').forEach(cb => {
        cb.checked = checked;
        const row = cb.closest('tr');
        if (row) {
            row.classList.toggle('bg-rose-50/40', checked);
        }
    });
    updateItemSelectionUI();
}

async function loadItems() {
    const search = document.getElementById('item-search-input')?.value || '';
    const category = document.getElementById('item-category-filter')?.value || '';

    let url = `/api/items?`;
    if (currentItemTypeFilter) url += `item_type=${encodeURIComponent(currentItemTypeFilter)}&`;
    if (category) url += `category=${encodeURIComponent(category)}&`;
    if (search) url += `search=${encodeURIComponent(search)}&`;
    if (currentLowStockOnly) url += `low_stock_only=true&`;

    try {
        const { data: items } = await apiRequest(url);
        cachedItems = items || [];

        // Prune selections so only currently visible items remain selected
        const visibleIdSet = new Set(cachedItems.map(i => Number(i.id)));
        selectedItemIds = new Set([...selectedItemIds].filter(id => visibleIdSet.has(id)));

        const tableBody = document.getElementById('items-table-body');
        document.getElementById('item-filtered-count').innerText = cachedItems.length.toLocaleString();

        if (cachedItems.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="13" class="py-12 text-center text-slate-400">조건에 일치하는 품목이 없습니다.</td></tr>`;
            updateItemSelectionUI();
            return;
        }

        let html = '';
        cachedItems.forEach(item => {
            const isPart = item.item_type === 'part';
            const isOutOfStock = item.current_stock === 0;
            const isLowStock = item.safety_stock > 0 && item.current_stock < item.safety_stock;
            const isChecked = selectedItemIds.has(Number(item.id));

            let statusBadge = '';
            if (isOutOfStock) {
                statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700 animate-pulse">결품(0)</span>';
            } else if (isLowStock) {
                statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700">재고부족</span>';
            } else {
                statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-700">정상</span>';
            }

            html += `
                <tr id="item-row-${item.id}" class="hover:bg-slate-50/80 transition-colors ${isChecked ? 'bg-rose-50/40' : ''}">
                    <td class="py-3 px-3 text-center">
                        <input type="checkbox" class="item-row-checkbox w-4 h-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500 cursor-pointer" data-id="${item.id}" ${isChecked ? 'checked' : ''} onchange="toggleItemSelection(${item.id}, this.checked)">
                    </td>
                    <td class="py-3 px-4 font-mono font-bold text-teal-700">${item.item_code}</td>
                    <td class="py-3 px-4">
                        <span class="px-2 py-0.5 rounded-md text-[10px] font-bold ${isPart ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}">
                            ${isPart ? '생산부품' : '완제품'}
                        </span>
                    </td>
                    <td class="py-3 px-4 text-slate-600">${item.category || '-'}</td>
                    <td class="py-3 px-4 font-bold text-slate-900">${item.name}</td>
                    <td class="py-3 px-4 text-slate-500 font-mono">${item.spec || '-'}</td>
                    <td class="py-3 px-4 text-slate-600">${item.unit || 'EA'}</td>
                    <td class="py-3 px-4 text-slate-600"><span class="px-1.5 py-0.5 bg-slate-100 rounded text-[11px]">${item.location || '-'}</span></td>
                    <td class="py-3 px-4 text-right text-slate-700">₩${(item.unit_price || 0).toLocaleString()}</td>
                    <td class="py-3 px-4 text-right font-extrabold ${isOutOfStock ? 'text-rose-600' : (isLowStock ? 'text-amber-600' : 'text-slate-900')}">
                        ${item.current_stock.toLocaleString()}
                    </td>
                    <td class="py-3 px-4 text-right text-slate-500">${item.safety_stock.toLocaleString()}</td>
                    <td class="py-3 px-4 text-center">${statusBadge}</td>
                    <td class="py-3 px-4 text-center">
                        <div class="flex items-center justify-center space-x-1.5">
                            <button onclick="openInboundModal(${item.id})" class="p-1 text-sky-600 hover:bg-sky-50 rounded" title="입고">
                                <i class="fa-solid fa-arrow-down text-xs"></i>
                            </button>
                            <button onclick="openOutboundModal(${item.id})" class="p-1 text-rose-600 hover:bg-rose-50 rounded" title="출고">
                                <i class="fa-solid fa-arrow-up text-xs"></i>
                            </button>
                            <button onclick="printItemLabel(${item.id})" class="p-1 text-slate-600 hover:bg-slate-100 rounded" title="바코드 라벨 인쇄">
                                <i class="fa-solid fa-barcode text-xs"></i>
                            </button>
                            <button onclick="openItemModal(${item.id})" class="p-1 text-teal-600 hover:bg-teal-50 rounded" title="수정">
                                <i class="fa-solid fa-pen-to-square text-xs"></i>
                            </button>
                            <button onclick="deleteItem(${item.id}, '${item.name}')" class="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded" title="삭제">
                                <i class="fa-solid fa-trash-can text-xs"></i>
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        });
        tableBody.innerHTML = html;
        document.getElementById('item-total-master-count').innerText = cachedItems.length;
        updateItemSelectionUI();

    } catch (err) {
        console.error('loadItems error:', err);
    }
}

function filterItemsByType(type) {
    currentItemTypeFilter = type;
    currentLowStockOnly = false;
    updateItemFilterUI();
    loadItems();
}

function toggleLowStockItemFilter() {
    currentLowStockOnly = !currentLowStockOnly;
    updateItemFilterUI();
    loadItems();
}

function updateItemFilterUI() {
    ['all', 'part', 'product'].forEach(t => {
        const btn = document.getElementById(`item-filter-${t}`);
        if (!btn) return;
        if ((t === 'all' && !currentItemTypeFilter && !currentLowStockOnly) || (t === currentItemTypeFilter && !currentLowStockOnly)) {
            btn.className = 'px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-white text-slate-800 shadow-xs transition-all';
        } else {
            btn.className = 'px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 transition-all';
        }
    });

    const lowBtn = document.getElementById('item-filter-low');
    if (lowBtn) {
        if (currentLowStockOnly) {
            lowBtn.className = 'px-3.5 py-1.5 rounded-lg text-xs font-bold bg-rose-600 text-white shadow-xs transition-all';
        } else {
            lowBtn.className = 'px-3.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-50 transition-all';
        }
    }
}

let itemSearchTimeout = null;
function handleItemSearch(e) {
    clearTimeout(itemSearchTimeout);
    itemSearchTimeout = setTimeout(() => {
        loadItems();
    }, 300);
}

async function openItemModal(itemId = null) {
    document.getElementById('itemForm').reset();
    document.getElementById('itemFormId').value = '';

    const initialStockDiv = document.getElementById('initialStockDiv');

    if (itemId) {
        document.getElementById('itemModalTitle').innerText = '품목 정보 수정';
        if (initialStockDiv) initialStockDiv.classList.add('hidden');

        try {
            const { data: item } = await apiRequest(`/api/items/${itemId}`);

            document.getElementById('itemFormId').value = item.id;
            document.getElementById('itemFormType').value = item.item_type;
            document.getElementById('itemFormCategory').value = item.category || '';
            document.getElementById('itemFormCode').value = item.item_code || '';
            document.getElementById('itemFormName').value = item.name;
            document.getElementById('itemFormSpec').value = item.spec || '';
            document.getElementById('itemFormUnit').value = item.unit || 'EA';
            document.getElementById('itemFormLocation').value = item.location || '';
            document.getElementById('itemFormUnitPrice').value = item.unit_price || 0;
            document.getElementById('itemFormSafety').value = item.safety_stock || 0;
            document.getElementById('itemFormNote').value = item.note || '';
        } catch (err) {
            Swal.fire('오류', '품목 정보를 불러오지 못했습니다.', 'error');
            return;
        }
    } else {
        document.getElementById('itemModalTitle').innerText = '신규 품목 등록';
        if (initialStockDiv) initialStockDiv.classList.remove('hidden');
    }

    openModal('itemModal');
}

async function submitItemForm(e) {
    e.preventDefault();
    const itemId = document.getElementById('itemFormId').value;
    const itemData = {
        name: document.getElementById('itemFormName').value.trim(),
        item_type: document.getElementById('itemFormType').value,
        category: document.getElementById('itemFormCategory').value.trim() || '일반',
        item_code: document.getElementById('itemFormCode').value.trim() || null,
        spec: document.getElementById('itemFormSpec').value.trim() || null,
        unit: document.getElementById('itemFormUnit').value.trim() || 'EA',
        location: document.getElementById('itemFormLocation').value.trim() || null,
        unit_price: parseInt(document.getElementById('itemFormUnitPrice').value) || 0,
        safety_stock: parseInt(document.getElementById('itemFormSafety').value) || 0,
        note: document.getElementById('itemFormNote').value.trim() || null
    };

    if (!itemId) {
        itemData.current_stock = parseInt(document.getElementById('itemFormStock').value) || 0;
    }

    try {
        const url = itemId ? `/api/items/${itemId}` : '/api/items';
        const method = itemId ? 'PUT' : 'POST';

        await apiRequest(url, {
            method: method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(itemData)
        });

        closeModal('itemModal');
        Swal.fire({
            icon: 'success',
            title: itemId ? '수정 완료' : '등록 완료',
            text: '품목 정보가 정상적으로 저장되었습니다.',
            timer: 1500,
            showConfirmButton: false
        });
        loadItems();
        preloadItemOptions();
    } catch (err) {
        Swal.fire('오류', err.message, 'error');
    }
}

async function deleteItem(id, name) {
    const result = await Swal.fire({
        title: '품목 삭제 확인',
        html: `<strong>[${name}]</strong> 품목을 삭제하시겠습니까?<br><span class="text-xs text-rose-500">관련된 모든 입출고 이력 및 BOM 구성도 함께 삭제됩니다.</span>`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#e11d48',
        cancelButtonColor: '#64748b',
        confirmButtonText: '삭제',
        cancelButtonText: '취소'
    });

    if (result.isConfirmed) {
        try {
            await apiRequest(`/api/items/${id}`, { method: 'DELETE' });
            selectedItemIds.delete(Number(id));
            Swal.fire('삭제 완료', '품목이 삭제되었습니다.', 'success');
            loadItems();
            preloadItemOptions();
        } catch (err) {
            Swal.fire('오류', err.message, 'error');
        }
    }
}

async function deleteSelectedItems() {
    const ids = [...selectedItemIds];
    if (ids.length === 0) return;

    const selectedItems = cachedItems.filter(i => selectedItemIds.has(Number(i.id)));
    const previewNames = selectedItems.slice(0, 5).map(i => `• [${i.item_code}] ${i.name}`).join('<br>');
    const extraMsg = selectedItems.length > 5 ? `<br><span class="text-slate-500">...외 ${selectedItems.length - 5}개 품목</span>` : '';

    const result = await Swal.fire({
        title: `선택 품목 일괄 삭제 (${ids.length}건)`,
        html: `
            <div class="text-left text-xs space-y-2 mt-1">
                <p class="font-semibold text-slate-700">선택한 <strong class="text-rose-600">${ids.length}개</strong> 품목을 일괄 삭제하시겠습니까?</p>
                <div class="p-2.5 bg-slate-50 border border-slate-200 rounded-lg max-h-32 overflow-y-auto text-slate-600 leading-relaxed">
                    ${previewNames}${extraMsg}
                </div>
                <p class="text-rose-500 font-medium">※ 관련된 모든 입출고 이력 및 BOM 구성도 함께 삭제되며 복구할 수 없습니다.</p>
            </div>
        `,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#e11d48',
        cancelButtonColor: '#64748b',
        confirmButtonText: `${ids.length}건 일괄 삭제`,
        cancelButtonText: '취소'
    });

    if (result.isConfirmed) {
        try {
            const { data } = await apiRequest('/api/items/bulk-delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ids })
            });
            selectedItemIds.clear();
            Swal.fire('일괄 삭제 완료', data?.message || `${ids.length}개 품목이 삭제되었습니다.`, 'success');
            loadItems();
            preloadItemOptions();
            if (currentActiveTab === 'dashboard') loadDashboard();
        } catch (err) {
            Swal.fire('오류', err.message, 'error');
        }
    }
}

// ==============================================================================
// 3. 입출고 관리
// ==============================================================================

async function preloadItemOptions() {
    try {
        const { data: items } = await apiRequest('/api/items');
        cachedItems = items || [];

        const inboundSelect = document.getElementById('inboundItemId');
        const outboundSelect = document.getElementById('outboundItemId');
        const prodProductSelect = document.getElementById('prodModalProductId');

        if (inboundSelect) {
            inboundSelect.innerHTML = '<option value="">입고할 품목을 선택하세요</option>' +
                cachedItems.map(i => `<option value="${i.id}">[${i.item_code}] ${i.name} (${i.spec || '-'}) - 현재: ${i.current_stock}${i.unit}</option>`).join('');
        }
        if (outboundSelect) {
            outboundSelect.innerHTML = '<option value="">출고할 품목을 선택하세요</option>' +
                cachedItems.map(i => `<option value="${i.id}">[${i.item_code}] ${i.name} (${i.spec || '-'}) - 출고가능: ${i.current_stock}${i.unit}</option>`).join('');
        }
        if (prodProductSelect) {
            const products = cachedItems.filter(i => i.item_type === 'product');
            prodProductSelect.innerHTML = '<option value="">생산할 완제품을 선택하세요</option>' +
                products.map(i => `<option value="${i.id}">[${i.item_code}] ${i.name} (${i.spec || '-'}) - 현재고: ${i.current_stock}${i.unit}</option>`).join('');
        }
    } catch (err) {
        console.error('preloadItemOptions error:', err);
    }
}

function updateInboundItemInfo() {
    const itemId = document.getElementById('inboundItemId').value;
    const item = cachedItems.find(i => i.id == itemId);
    const hint = document.getElementById('inboundItemHint');
    if (item && hint) {
        hint.innerHTML = `현재고: <strong class="text-teal-700">${item.current_stock} ${item.unit}</strong> | 위치: <strong>${item.location || '-'}</strong> | 단가: ₩${(item.unit_price || 0).toLocaleString()}`;
        if (item.unit_price && !document.getElementById('inboundUnitPrice').value) {
            document.getElementById('inboundUnitPrice').value = item.unit_price;
        }
    }
}

function updateOutboundItemInfo() {
    const itemId = document.getElementById('outboundItemId').value;
    const item = cachedItems.find(i => i.id == itemId);
    const hint = document.getElementById('outboundItemHint');
    if (item && hint) {
        hint.innerHTML = `출고 가능 현재고: <strong class="text-rose-700">${item.current_stock} ${item.unit}</strong> | 위치: <strong>${item.location || '-'}</strong>`;
        if (item.unit_price && !document.getElementById('outboundUnitPrice').value) {
            document.getElementById('outboundUnitPrice').value = item.unit_price;
        }
    }
}

function openInboundModal(preselectedItemId = null) {
    document.getElementById('inboundForm').reset();
    preloadItemOptions().then(() => {
        if (preselectedItemId) {
            document.getElementById('inboundItemId').value = preselectedItemId;
            updateInboundItemInfo();
        }
    });
    openModal('inboundModal');
}

function openOutboundModal(preselectedItemId = null) {
    document.getElementById('outboundForm').reset();
    preloadItemOptions().then(() => {
        if (preselectedItemId) {
            document.getElementById('outboundItemId').value = preselectedItemId;
            updateOutboundItemInfo();
        }
    });
    openModal('outboundModal');
}

async function submitInboundForm(e) {
    e.preventDefault();
    const itemId = parseInt(document.getElementById('inboundItemId').value);
    const qty = parseInt(document.getElementById('inboundQuantity').value);

    if (!itemId || !qty) return;

    const data = {
        item_id: itemId,
        tx_type: 'in',
        sub_type: document.getElementById('inboundSubType').value,
        quantity: qty,
        unit_price: parseInt(document.getElementById('inboundUnitPrice').value) || 0,
        lot_number: document.getElementById('inboundLot').value.trim(),
        company_name: document.getElementById('inboundCompany').value.trim(),
        worker: document.getElementById('inboundWorker').value.trim(),
        note: document.getElementById('inboundNote').value.trim()
    };

    try {
        await apiRequest('/api/transactions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        closeModal('inboundModal');
        Swal.fire({
            icon: 'success',
            title: '입고 완료',
            text: `수량 ${qty.toLocaleString()}개가 정상 입고 처리되었습니다.`,
            timer: 1500,
            showConfirmButton: false
        });

        if (currentActiveTab === 'dashboard') loadDashboard();
        if (currentActiveTab === 'items') loadItems();
        if (currentActiveTab === 'transactions') loadTransactions();
    } catch (err) {
        Swal.fire('입고 오류', err.message, 'error');
    }
}

async function submitOutboundForm(e) {
    e.preventDefault();
    const itemId = parseInt(document.getElementById('outboundItemId').value);
    const qty = parseInt(document.getElementById('outboundQuantity').value);

    if (!itemId || !qty) return;

    const data = {
        item_id: itemId,
        tx_type: 'out',
        sub_type: document.getElementById('outboundSubType').value,
        quantity: qty,
        unit_price: parseInt(document.getElementById('outboundUnitPrice').value) || 0,
        lot_number: document.getElementById('outboundLot').value.trim(),
        company_name: document.getElementById('outboundCompany').value.trim(),
        worker: document.getElementById('outboundWorker').value.trim(),
        note: document.getElementById('outboundNote').value.trim()
    };

    try {
        await apiRequest('/api/transactions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        closeModal('outboundModal');
        Swal.fire({
            icon: 'success',
            title: '출고 완료',
            text: `수량 ${qty.toLocaleString()}개가 정상 출고 처리되었습니다.`,
            timer: 1500,
            showConfirmButton: false
        });

        if (currentActiveTab === 'dashboard') loadDashboard();
        if (currentActiveTab === 'items') loadItems();
        if (currentActiveTab === 'transactions') loadTransactions();
    } catch (err) {
        Swal.fire('출고 오류', err.message, 'error');
    }
}

async function loadTransactions() {
    const search = document.getElementById('tx-search-input')?.value || '';
    const txType = document.getElementById('tx-type-filter')?.value || '';
    const itemType = document.getElementById('tx-item-type-filter')?.value || '';
    const startDate = document.getElementById('tx-start-date')?.value || '';
    const endDate = document.getElementById('tx-end-date')?.value || '';

    let url = `/api/transactions?`;
    if (txType) url += `tx_type=${txType}&`;
    if (itemType) url += `item_type=${itemType}&`;
    if (startDate) url += `start_date=${startDate}&`;
    if (endDate) url += `end_date=${endDate}&`;
    if (search) url += `search=${encodeURIComponent(search)}&`;

    try {
        const { data: txs } = await apiRequest(url);
        cachedTransactions = txs || [];

        const tableBody = document.getElementById('tx-table-body');
        document.getElementById('tx-count').innerText = cachedTransactions.length.toLocaleString();

        if (cachedTransactions.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="13" class="py-12 text-center text-slate-400">조회된 입출고 이력이 없습니다.</td></tr>`;
            return;
        }

        let html = '';
        cachedTransactions.forEach(tx => {
            const isIn = tx.tx_type === 'in';
            const isPart = tx.item_type === 'part';

            html += `
                <tr class="hover:bg-slate-50/80 transition-colors">
                    <td class="py-3 px-4 text-slate-500 font-mono text-[11px]">${tx.timestamp}</td>
                    <td class="py-3 px-4">
                        <span class="px-2 py-0.5 rounded text-[10px] font-bold ${isIn ? 'bg-sky-50 text-sky-700 border border-sky-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}">
                            ${isIn ? '입고' : '출고'}
                        </span>
                    </td>
                    <td class="py-3 px-4 font-medium text-slate-700">${tx.sub_type || '-'}</td>
                    <td class="py-3 px-4 font-mono text-teal-700 font-semibold">${tx.item_code}</td>
                    <td class="py-3 px-4 font-bold text-slate-900">${tx.item_name}</td>
                    <td class="py-3 px-4">
                        <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold ${isPart ? 'bg-indigo-50 text-indigo-600' : 'bg-emerald-50 text-emerald-600'}">
                            ${isPart ? '부품' : '완제품'}
                        </span>
                    </td>
                    <td class="py-3 px-4 text-slate-500">${tx.item_spec || '-'}</td>
                    <td class="py-3 px-4 text-right font-extrabold ${isIn ? 'text-sky-700' : 'text-rose-700'}">
                        ${isIn ? '+' : '-'}${tx.quantity.toLocaleString()} ${tx.unit}
                    </td>
                    <td class="py-3 px-4 font-mono text-slate-600 text-[11px]">${tx.lot_number || '-'}</td>
                    <td class="py-3 px-4 text-slate-700">${tx.company_name || '-'}</td>
                    <td class="py-3 px-4 text-slate-600">${tx.worker || '-'}</td>
                    <td class="py-3 px-4 text-slate-500 text-[11px] max-w-xs truncate" title="${tx.note}">${tx.note || '-'}</td>
                    <td class="py-3 px-4 text-center">
                        <div class="flex items-center justify-center space-x-1">
                            <button onclick="openEditTxModal(${tx.id})" class="p-1 text-slate-600 hover:text-teal-600 rounded" title="수정">
                                <i class="fa-solid fa-pen text-xs"></i>
                            </button>
                            <button onclick="cancelTransaction(${tx.id})" class="p-1 text-slate-400 hover:text-rose-600 rounded" title="거래 취소 및 재고 롤백">
                                <i class="fa-solid fa-trash-can text-xs"></i>
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        });
        tableBody.innerHTML = html;

    } catch (err) {
        console.error('loadTransactions error:', err);
    }
}

function setTxDateRange(preset) {
    const today = new Date();
    const pad = n => n < 10 ? '0' + n : n;
    const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    ['all', 'today', '7days', 'month'].forEach(p => {
        const btn = document.getElementById(`tx-range-${p}`);
        if (btn) {
            if (p === preset) {
                btn.className = 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-white text-slate-800 shadow-xs';
            } else {
                btn.className = 'px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900';
            }
        }
    });

    const startInput = document.getElementById('tx-start-date');
    const endInput = document.getElementById('tx-end-date');

    if (preset === 'all') {
        startInput.value = '';
        endInput.value = '';
    } else if (preset === 'today') {
        startInput.value = fmt(today);
        endInput.value = fmt(today);
    } else if (preset === '7days') {
        const d = new Date(today);
        d.setDate(d.getDate() - 7);
        startInput.value = fmt(d);
        endInput.value = fmt(today);
    } else if (preset === 'month') {
        const d = new Date(today.getFullYear(), today.getMonth(), 1);
        startInput.value = fmt(d);
        endInput.value = fmt(today);
    }
    loadTransactions();
}

let txSearchTimeout = null;
function handleTxSearch(e) {
    clearTimeout(txSearchTimeout);
    txSearchTimeout = setTimeout(() => {
        loadTransactions();
    }, 300);
}

function openEditTxModal(txId) {
    const tx = cachedTransactions.find(t => t.id === txId);
    if (!tx) return;

    document.getElementById('editTxId').value = tx.id;
    document.getElementById('editTxQuantity').value = tx.quantity;
    document.getElementById('editTxLot').value = tx.lot_number || '';
    document.getElementById('editTxCompany').value = tx.company_name || '';
    document.getElementById('editTxWorker').value = tx.worker || '';
    document.getElementById('editTxNote').value = tx.note || '';

    openModal('editTxModal');
}

async function submitEditTxForm(e) {
    e.preventDefault();
    const txId = document.getElementById('editTxId').value;
    const data = {
        quantity: parseInt(document.getElementById('editTxQuantity').value),
        lot_number: document.getElementById('editTxLot').value.trim(),
        company_name: document.getElementById('editTxCompany').value.trim(),
        worker: document.getElementById('editTxWorker').value.trim(),
        note: document.getElementById('editTxNote').value.trim()
    };

    try {
        await apiRequest(`/api/transactions/${txId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        closeModal('editTxModal');
        Swal.fire('수정 완료', '입출고 이력 및 현재고가 정정되었습니다.', 'success');
        loadTransactions();
    } catch (err) {
        Swal.fire('오류', err.message, 'error');
    }
}

async function cancelTransaction(txId) {
    const result = await Swal.fire({
        title: '거래 이력 취소 확인',
        text: '해당 거래를 취소하면 재고가 거래 이전 상태로 자동 복원됩니다. 계속하시겠습니까?',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#e11d48',
        cancelButtonColor: '#64748b',
        confirmButtonText: '거래 취소 및 재고 롤백',
        cancelButtonText: '닫기'
    });

    if (result.isConfirmed) {
        try {
            await apiRequest(`/api/transactions/${txId}`, { method: 'DELETE' });
            Swal.fire('취소 완료', '거래가 취소되고 재고가 정상 복원되었습니다.', 'success');
            loadTransactions();
        } catch (err) {
            Swal.fire('오류', err.message, 'error');
        }
    }
}

// ==============================================================================
// 4. 생산 관리 & BOM 조립
// ==============================================================================

let allProductsList = [];

async function loadProductionTab() {
    try {
        const { data: products } = await apiRequest('/api/items?item_type=product');
        allProductsList = products || [];

        const countEl = document.getElementById('bom-product-count');
        if (countEl) countEl.innerText = `총 ${allProductsList.length}개`;

        renderBOMProductList(allProductsList);

        if (allProductsList.length > 0 && !selectedBOMProductId) {
            selectProductForBOM(allProductsList[0].id);
        } else if (selectedBOMProductId) {
            selectProductForBOM(selectedBOMProductId);
        }
    } catch (err) {
        console.error('loadProductionTab error:', err);
    }
}

function renderBOMProductList(products) {
    const container = document.getElementById('bom-product-list');
    if (!container) return;

    if (products.length === 0) {
        container.innerHTML = `<div class="p-4 text-center text-xs text-slate-400">등록된 완제품이 없습니다.</div>`;
        return;
    }

    let html = '';
    products.forEach(p => {
        const isSelected = p.id === selectedBOMProductId;
        html += `
            <button onclick="selectProductForBOM(${p.id})" class="w-full text-left p-3 rounded-xl border transition-all ${isSelected ? 'bg-teal-50/80 border-teal-500 shadow-xs' : 'bg-white border-slate-200/80 hover:bg-slate-50'}">
                <div class="flex items-center justify-between mb-1">
                    <span class="text-[11px] font-bold font-mono text-teal-700">${p.item_code}</span>
                    <span class="text-[11px] text-slate-500 font-semibold">재고: ${p.current_stock} ${p.unit}</span>
                </div>
                <h4 class="text-xs font-bold text-slate-900 truncate">${p.name}</h4>
                <p class="text-[11px] text-slate-500 truncate">${p.spec || '-'}</p>
            </button>
        `;
    });
    container.innerHTML = html;
}

function filterBOMProductList() {
    const q = document.getElementById('bom-search-input')?.value.toLowerCase() || '';
    const filtered = allProductsList.filter(p => p.name.toLowerCase().includes(q) || (p.item_code && p.item_code.toLowerCase().includes(q)) || (p.spec && p.spec.toLowerCase().includes(q)));
    renderBOMProductList(filtered);
}

async function selectProductForBOM(productId) {
    selectedBOMProductId = productId;
    renderBOMProductList(allProductsList);

    try {
        const { data: item } = await apiRequest(`/api/items/${productId}`);

        document.getElementById('bom-detail-code').innerText = item.item_code;
        document.getElementById('bom-detail-name').innerText = item.name;
        document.getElementById('bom-detail-spec').innerText = `규격: ${item.spec || '-'} | 적재위치: ${item.location || '-'} | 현재고: ${item.current_stock} ${item.unit}`;

        const { data: bomList } = await apiRequest(`/api/bom/${productId}`);
        currentBOMData = bomList || [];

        const tableBody = document.getElementById('bom-parts-table-body');
        if (currentBOMData.length === 0) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="6" class="py-10 text-center text-slate-400 text-xs">
                        <i class="fa-solid fa-layer-group text-slate-300 text-2xl mb-2 block"></i>
                        설정된 부품 소요량(BOM)이 없습니다.<br>
                        <button onclick="openEditBOMModal()" class="mt-2 text-brand-600 hover:underline font-bold">+ BOM 부품 구성 설정하기</button>
                    </td>
                </tr>
            `;
            return;
        }

        let html = '';
        currentBOMData.forEach(b => {
            const hasStock = b.current_stock >= b.quantity_required;
            html += `
                <tr class="hover:bg-slate-50/80 transition-colors">
                    <td class="py-2.5 px-3 font-mono font-semibold text-indigo-700">${b.part_code}</td>
                    <td class="py-2.5 px-3 font-bold text-slate-800">${b.part_name}</td>
                    <td class="py-2.5 px-3 text-slate-500">${b.spec}</td>
                    <td class="py-2.5 px-3 text-right font-extrabold text-teal-700">${b.quantity_required} ${b.unit}</td>
                    <td class="py-2.5 px-3 text-right font-semibold ${hasStock ? 'text-slate-800' : 'text-rose-600'}">${b.current_stock} ${b.unit}</td>
                    <td class="py-2.5 px-3 text-center">
                        ${hasStock ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-700">충족</span>' : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700">부족</span>'}
                    </td>
                </tr>
            `;
        });
        tableBody.innerHTML = html;

    } catch (err) {
        console.error('selectProductForBOM error:', err);
    }
}

function openProductionModal(preselectedId = null) {
    document.getElementById('productionForm').reset();
    preloadItemOptions().then(() => {
        const prodSelect = document.getElementById('prodModalProductId');
        if (preselectedId) {
            prodSelect.value = preselectedId;
        } else if (selectedBOMProductId) {
            prodSelect.value = selectedBOMProductId;
        }
        calculateProductionRequirements();
    });
    openModal('productionModal');
}

function quickProduceSelectedProduct() {
    if (selectedBOMProductId) {
        openProductionModal(selectedBOMProductId);
    }
}

async function calculateProductionRequirements() {
    const productId = document.getElementById('prodModalProductId').value;
    const qty = parseInt(document.getElementById('prodModalQuantity').value) || 0;
    const previewContainer = document.getElementById('prod-parts-preview');
    const badge = document.getElementById('prod-stock-check-badge');
    const submitBtn = document.getElementById('btn-execute-production');

    if (!productId || qty <= 0) {
        previewContainer.innerHTML = '<p class="text-slate-400 text-center py-2">완제품과 수량을 지정하세요.</p>';
        return;
    }

    try {
        const { data: bomList } = await apiRequest(`/api/bom/${productId}`);

        if (!bomList || bomList.length === 0) {
            previewContainer.innerHTML = '<p class="text-rose-500 text-center py-2">이 완제품에 설정된 BOM(부품 소요량)이 없습니다.</p>';
            badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-100 text-rose-700';
            badge.innerText = 'BOM 없음';
            return;
        }

        let allSufficient = true;
        let html = '';

        bomList.forEach(b => {
            const needed = b.quantity_required * qty;
            const isOk = b.current_stock >= needed;
            if (!isOk) allSufficient = false;

            html += `
                <div class="flex items-center justify-between py-1 border-b border-slate-200/60 last:border-0">
                    <span class="text-slate-800 font-medium">${b.part_name} (${b.spec})</span>
                    <div class="text-right">
                        <span class="text-slate-500">필요: <b>${needed}</b> ${b.unit}</span>
                        <span class="ml-2 ${isOk ? 'text-emerald-600' : 'text-rose-600 font-bold'}">
                            (현재: ${b.current_stock} ${b.unit})
                        </span>
                    </div>
                </div>
            `;
        });

        previewContainer.innerHTML = html;

        if (allSufficient) {
            badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-700';
            badge.innerText = '재고 충족 (생산 가능)';
            submitBtn.disabled = false;
        } else {
            badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700 animate-pulse';
            badge.innerText = '부품 재고 부족!';
        }
    } catch (err) {
        console.error('calculateProductionRequirements error:', err);
    }
}

async function submitProductionForm(e) {
    e.preventDefault();
    const productId = parseInt(document.getElementById('prodModalProductId').value);
    const qty = parseInt(document.getElementById('prodModalQuantity').value);
    const lot = document.getElementById('prodModalLot').value.trim();
    const worker = document.getElementById('prodModalWorker').value.trim();
    const note = document.getElementById('prodModalNote').value.trim();

    if (!productId || qty <= 0) return;

    try {
        const { data } = await apiRequest('/api/production', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                product_id: productId,
                quantity: qty,
                lot_number: lot,
                worker: worker,
                note: note
            })
        });

        closeModal('productionModal');
        Swal.fire({
            icon: 'success',
            title: '생산 작업 완료!',
            html: `
                <div class="text-left text-xs space-y-2 mt-2">
                    <p class="text-sm font-bold text-slate-800">${data.message}</p>
                    <div class="p-3 bg-slate-100 rounded-xl font-mono">
                        발급된 LOT: <strong class="text-teal-700">${data.lot_number}</strong>
                    </div>
                    <p class="text-slate-500">소요된 모든 부품이 자동 출고 차감되었으며, 완제품 재고가 정상 증가하였습니다.</p>
                </div>
            `,
            confirmButtonColor: '#0d9488'
        });

        loadProductionTab();
    } catch (err) {
        Swal.fire('생산 실행 오류', err.message, 'error');
    }
}

async function openEditBOMModal() {
    if (!selectedBOMProductId) return;

    document.getElementById('editBomProductId').value = selectedBOMProductId;
    const prod = allProductsList.find(p => p.id === selectedBOMProductId);
    if (prod) {
        document.getElementById('editBomModalSubtitle').innerText = `[${prod.name}] 1개 생산 시 소요되는 부품을 구성하세요.`;
    }

    const container = document.getElementById('editBomRowsContainer');
    container.innerHTML = '';

    const { data: allParts } = await apiRequest('/api/items?item_type=part');
    const { data: currentBOM } = await apiRequest(`/api/bom/${selectedBOMProductId}`);

    if (!currentBOM || currentBOM.length === 0) {
        addBOMRow(allParts);
    } else {
        currentBOM.forEach(b => {
            addBOMRow(allParts, b.part_id, b.quantity_required);
        });
    }

    window._cachedPartsForBOM = allParts;
    openModal('editBomModal');
}

function addBOMRow(parts = null, selectedPartId = null, qty = 1) {
    const allParts = parts || window._cachedPartsForBOM || [];
    const container = document.getElementById('editBomRowsContainer');
    const rowId = 'bom-row-' + Date.now() + '-' + Math.random().toString(36).substring(2, 5);

    const div = document.createElement('div');
    div.id = rowId;
    div.className = 'flex items-center space-x-2 p-2 bg-slate-50 rounded-xl border border-slate-200';

    div.innerHTML = `
        <select class="bom-part-select flex-1 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs">
            <option value="">부품을 선택하세요</option>
            ${allParts.map(p => `<option value="${p.id}" ${p.id === selectedPartId ? 'selected' : ''}>[${p.item_code}] ${p.name} (${p.spec || '-'})</option>`).join('')}
        </select>
        <div class="flex items-center space-x-1">
            <span class="text-xs text-slate-500 font-medium">소요량:</span>
            <input type="number" value="${qty}" min="1" class="bom-part-qty w-20 px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-teal-700">
        </div>
        <button type="button" onclick="document.getElementById('${rowId}').remove()" class="p-1.5 text-slate-400 hover:text-rose-600 rounded">
            <i class="fa-solid fa-trash-can text-xs"></i>
        </button>
    `;
    container.appendChild(div);
}

async function saveBOMConfiguration() {
    const productId = parseInt(document.getElementById('editBomProductId').value);
    const rows = document.querySelectorAll('#editBomRowsContainer > div');
    const parts = [];

    rows.forEach(r => {
        const partId = parseInt(r.querySelector('.bom-part-select').value);
        const qty = parseInt(r.querySelector('.bom-part-qty').value);
        if (partId && qty > 0) {
            parts.push({ part_id: partId, quantity_required: qty });
        }
    });

    try {
        await apiRequest('/api/bom', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ product_id: productId, parts: parts })
        });

        closeModal('editBomModal');
        Swal.fire('저장 완료', 'BOM 부품 구성이 성공적으로 등록되었습니다.', 'success');
        selectProductForBOM(productId);
    } catch (err) {
        Swal.fire('오류', err.message, 'error');
    }
}

// ==============================================================================
// 5. 월별 통계
// ==============================================================================

async function loadMonthlyStats() {
    const year = parseInt(document.getElementById('monthly-year-select')?.value) || 2026;
    try {
        const { data: stats } = await apiRequest(`/api/statistics/monthly?year=${year}`);
        const tableBody = document.getElementById('monthly-table-body');

        if (!stats || stats.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="8" class="py-12 text-center text-slate-400">해당 연도의 집계 데이터가 없습니다.</td></tr>`;
            return;
        }

        let html = '';
        stats.forEach(s => {
            const isPart = s.item_type === 'part';
            html += `
                <tr class="hover:bg-slate-50/80 transition-colors">
                    <td class="py-3 px-4 font-mono font-bold text-slate-800">${s.month}</td>
                    <td class="py-3 px-4 font-mono text-teal-700 font-semibold">${s.item_code}</td>
                    <td class="py-3 px-4 font-bold text-slate-900">${s.item_name}</td>
                    <td class="py-3 px-4">
                        <span class="px-2 py-0.5 rounded text-[10px] font-semibold ${isPart ? 'bg-indigo-50 text-indigo-700' : 'bg-emerald-50 text-emerald-700'}">
                            ${isPart ? '부품' : '완제품'}
                        </span>
                    </td>
                    <td class="py-3 px-4 text-slate-500">${s.spec || '-'}</td>
                    <td class="py-3 px-4 text-right font-extrabold text-sky-700">+${s.total_in.toLocaleString()} ${s.unit}</td>
                    <td class="py-3 px-4 text-right font-extrabold text-rose-700">-${s.total_out.toLocaleString()} ${s.unit}</td>
                    <td class="py-3 px-4 text-right font-bold text-slate-900">${s.current_stock.toLocaleString()} ${s.unit}</td>
                </tr>
            `;
        });
        tableBody.innerHTML = html;
    } catch (err) {
        console.error('loadMonthlyStats error:', err);
    }
}

// ==============================================================================
// 6. 라벨 인쇄
// ==============================================================================

async function printItemLabel(itemId) {
    try {
        const { data: item } = await apiRequest(`/api/items/${itemId}`);

        document.getElementById('label-type-badge').innerText = item.item_type === 'product' ? '완제품' : '생산부품';
        document.getElementById('label-location').innerText = item.location ? `위치: ${item.location}` : '';
        document.getElementById('label-item-name').innerText = item.name;
        document.getElementById('label-item-spec').innerText = `규격: ${item.spec || '-'} | 단위: ${item.unit || 'EA'}`;
        document.getElementById('label-safety').innerText = `${item.safety_stock} ${item.unit || 'EA'}`;
        document.getElementById('label-code-str').innerText = item.item_code;

        JsBarcode('#label-barcode-svg', item.item_code, {
            format: 'CODE128',
            width: 2,
            height: 45,
            displayValue: true,
            fontSize: 12,
            font: 'monospace',
            textMargin: 3
        });

        const qrContainer = document.getElementById('label-qrcode-container');
        qrContainer.innerHTML = '';
        const qrPayload = JSON.stringify({
            code: item.item_code,
            name: item.name,
            spec: item.spec,
            type: item.item_type
        });

        new QRCode(qrContainer, {
            text: qrPayload,
            width: 80,
            height: 80,
            colorDark: '#0f172a',
            colorLight: '#ffffff',
            correctLevel: QRCode.CorrectLevel.M
        });

        openModal('labelModal');
    } catch (err) {
        Swal.fire('오류', '라벨 생성에 실패했습니다.', 'error');
    }
}

// ==============================================================================
// 7. 바코드 스캐너
// ==============================================================================

function openScannerModal() {
    openModal('scannerModal');
    setTimeout(() => {
        startQrScanner();
    }, 300);
}

function closeScannerModal() {
    stopQrScanner();
    closeModal('scannerModal');
}

function startQrScanner() {
    const readerDiv = document.getElementById('qr-reader');
    if (!readerDiv) return;

    if (!html5QrScanner) {
        html5QrScanner = new Html5Qrcode('qr-reader');
    }

    const qrConfig = { fps: 10, qrbox: { width: 220, height: 220 } };

    html5QrScanner.start(
        { facingMode: 'environment' },
        qrConfig,
        (decodedText) => {
            stopQrScanner();
            closeModal('scannerModal');
            handleScannedBarcode(decodedText);
        },
        (errorMessage) => { }
    ).catch(err => {
        readerDiv.innerHTML = `
            <div class="p-6 text-center text-xs text-slate-300">
                <i class="fa-solid fa-camera-slash text-2xl text-slate-400 mb-2 block"></i>
                카메라에 접근할 수 없거나 웹캠이 비활성화 상태입니다.<br>
                아래에 바코드 번호를 직접 입력하거나 스캐너 건을 사용하세요.
            </div>
        `;
    });
}

function stopQrScanner() {
    if (html5QrScanner && html5QrScanner.isScanning) {
        html5QrScanner.stop().catch(err => console.log(err));
    }
}

function handleManualBarcodeKey(e) {
    if (e.key === 'Enter') {
        handleManualBarcodeSearch();
    }
}

function handleManualBarcodeSearch() {
    const text = document.getElementById('manualBarcodeInput')?.value.trim();
    if (text) {
        closeScannerModal();
        handleScannedBarcode(text);
    }
}

async function handleScannedBarcode(barcodeText) {
    let searchCode = barcodeText;
    try {
        const obj = JSON.parse(barcodeText);
        if (obj.code) searchCode = obj.code;
    } catch (e) { }

    const { data: items } = await apiRequest(`/api/items?search=${encodeURIComponent(searchCode)}`);

    if (!items || items.length === 0) {
        Swal.fire('품목 미발견', `스캔된 코드 [${searchCode}]에 해당하는 품목이 없습니다.`, 'warning');
        return;
    }

    const item = items[0];
    const { value: action } = await Swal.fire({
        title: `[${item.item_code}] ${item.name}`,
        html: `규격: <b>${item.spec || '-'}</b> | 현재고: <strong class="text-teal-700 font-bold">${item.current_stock} ${item.unit}</strong><br>원하시는 작업을 선택하세요.`,
        showDenyButton: true,
        showCancelButton: true,
        confirmButtonText: '<i class="fa-solid fa-arrow-down mr-1"></i> 입고 등록',
        denyButtonText: '<i class="fa-solid fa-arrow-up mr-1"></i> 출고 등록',
        cancelButtonText: '품목 상세 보기',
        confirmButtonColor: '#0284c7',
        denyButtonColor: '#e11d48'
    });

    if (action === true) {
        openInboundModal(item.id);
    } else if (action === false) {
        openOutboundModal(item.id);
    } else {
        switchTab('items');
        document.getElementById('item-search-input').value = item.item_code;
        loadItems();
    }
}

// ==============================================================================
// 8. 모바일 연동 모달
// ==============================================================================

async function openNetworkModal() {
    try {
        const { data: net } = await apiRequest('/api/system/network-info');

        document.getElementById('network-url-display').innerText = net.url;
        const qrContainer = document.getElementById('network-qrcode');
        qrContainer.innerHTML = '';

        new QRCode(qrContainer, {
            text: net.url,
            width: 140,
            height: 140,
            colorDark: '#0f172a',
            colorLight: '#ffffff',
            correctLevel: QRCode.CorrectLevel.M
        });

        openModal('networkModal');
    } catch (err) {
        Swal.fire('오류', '네트워크 정보를 가져오지 못했습니다.', 'error');
    }
}

// ==============================================================================
// 9. 엑셀 연동
// ==============================================================================

function downloadExcelTemplate() {
    const headers = [
        ["품목코드(바코드)", "구분(part/product)", "품명", "규격", "카테고리", "단위", "적재위치", "단가", "초기재고", "안전재고", "비고"],
        ["PRT-1001", "part", "의료용 실리콘 튜브", "OD 2.0mm", "원자재", "M", "창고 A-01", 1200, 500, 200, "품목코드 직접 지정 예시"],
        ["8801234567890", "product", "경막외카테터", "EDEN-NC305", "완제품", "EA", "완제품실 B-1", 45000, 100, 50, "기존 바코드 번호 직접 입력 예시"],
        ["", "part", "루어락 커넥터", "Female PP", "부자재", "EA", "창고 B-02", 350, 1000, 300, "코드 비워둘 시 시스템 자동 발급"]
    ];

    const ws = XLSX.utils.aoa_to_sheet(headers);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "품목일괄등록양식");
    XLSX.writeFile(wb, "품목일괄등록_표준양식.xlsx");
}

function openExcelImportModal() {
    document.getElementById('excelFileInput').value = '';
    openModal('excelImportModal');
}

async function processExcelUpload() {
    const fileInput = document.getElementById('excelFileInput');
    if (!fileInput.files || fileInput.files.length === 0) {
        Swal.fire('파일 선택', '업로드할 엑셀 파일을 선택해주세요.', 'warning');
        return;
    }

    const file = fileInput.files[0];
    const reader = new FileReader();

    Swal.fire({
        title: '엑셀 데이터 분석 중...',
        text: '파일을 읽고 품목을 일괄 등록하고 있습니다.',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading()
    });

    reader.onload = async (e) => {
        try {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, { type: 'array' });
            
            // Find first sheet with rows
            let targetSheet = null;
            for (const name of workbook.SheetNames) {
                const ws = workbook.Sheets[name];
                if (ws && ws['!ref']) {
                    targetSheet = ws;
                    break;
                }
            }

            if (!targetSheet) {
                throw new Error('엑셀 파일에 유효한 시트가 없습니다.');
            }

            const rows = XLSX.utils.sheet_to_json(targetSheet, { header: 1, defval: '' });
            if (!rows || rows.length < 2) {
                throw new Error('엑셀 파일에 데이터가 비어있습니다. (최소 헤더 1행 + 데이터 1행 필요)');
            }

            // 1. Auto-detect Header Row Index (Search first 10 rows)
            let headerRowIndex = 0;
            let colMap = {
                code: -1,
                type: -1,
                name: -1,
                spec: -1,
                category: -1,
                unit: -1,
                location: -1,
                price: -1,
                stock: -1,
                safety: -1,
                note: -1
            };

            for (let r = 0; r < Math.min(10, rows.length); r++) {
                const rowCells = (rows[r] || []).map(c => String(c || '').trim().toLowerCase().replace(/\s+/g, ''));
                
                let foundName = -1;
                let foundType = -1;

                rowCells.forEach((cell, cIdx) => {
                    if (/^(품명|품목명|제품명|부품명|itemname|name|title)$/i.test(cell) || (cell.includes('품명') && !cell.includes('코드'))) {
                        foundName = cIdx;
                    }
                    if (/^(구분|유형|분류|type|itemtype|kind)$/i.test(cell) || cell.includes('구분') || cell.includes('유형')) {
                        foundType = cIdx;
                    }
                });

                if (foundName !== -1 || (foundType !== -1 && rowCells.length >= 3)) {
                    headerRowIndex = r;
                    // Map all columns from this header row
                    rowCells.forEach((cell, cIdx) => {
                        if (colMap.code === -1 && (cell.includes('코드') || cell.includes('바코드') || cell.includes('품번') || cell.includes('code') || cell.includes('barcode'))) {
                            colMap.code = cIdx;
                        } else if (colMap.type === -1 && (cell.includes('구분') || cell.includes('유형') || cell.includes('type'))) {
                            colMap.type = cIdx;
                        } else if (colMap.name === -1 && (cell.includes('품명') || cell.includes('품목명') || cell.includes('제품명') || cell.includes('부품명') || cell.includes('name') || cell.includes('title'))) {
                            colMap.name = cIdx;
                        } else if (colMap.spec === -1 && (cell.includes('규격') || cell.includes('사양') || cell.includes('spec') || cell.includes('size'))) {
                            colMap.spec = cIdx;
                        } else if (colMap.category === -1 && (cell.includes('카테고리') || cell.includes('category') || cell.includes('소분류') || cell.includes('대분류'))) {
                            colMap.category = cIdx;
                        } else if (colMap.unit === -1 && (cell.includes('단위') || cell.includes('unit') || cell.includes('uom'))) {
                            colMap.unit = cIdx;
                        } else if (colMap.location === -1 && (cell.includes('위치') || cell.includes('적재') || cell.includes('보관') || cell.includes('창고') || cell.includes('location'))) {
                            colMap.location = cIdx;
                        } else if (colMap.price === -1 && (cell.includes('단가') || cell.includes('가격') || cell.includes('price') || cell.includes('cost'))) {
                            colMap.price = cIdx;
                        } else if (colMap.stock === -1 && (cell.includes('현재고') || cell.includes('초기재고') || cell.includes('재고량') || cell.includes('재고') || cell.includes('stock') || cell.includes('qty')) && !cell.includes('안전')) {
                            colMap.stock = cIdx;
                        } else if (colMap.safety === -1 && (cell.includes('안전재고') || cell.includes('안전') || cell.includes('safety') || cell.includes('최소'))) {
                            colMap.safety = cIdx;
                        } else if (colMap.note === -1 && (cell.includes('비고') || cell.includes('메모') || cell.includes('특이') || cell.includes('note') || cell.includes('remark'))) {
                            colMap.note = cIdx;
                        }
                    });
                    break;
                }
            }

            // Fallback column mapping if headers weren't explicitly named
            if (colMap.name === -1) {
                // If col 0 looks like code or has 11 cols
                if (rows[0] && rows[0].length >= 11) {
                    colMap = { code: 0, type: 1, name: 2, spec: 3, category: 4, unit: 5, location: 6, price: 7, stock: 8, safety: 9, note: 10 };
                } else {
                    colMap = { code: -1, type: 0, name: 1, spec: 2, category: 3, unit: 4, location: 5, price: 6, stock: 7, safety: 8, note: 9 };
                }
            }

            // Number cleaner helper
            const parseNum = (val) => {
                if (val === null || val === undefined || val === '') return 0;
                if (typeof val === 'number') return Math.max(0, Math.round(val));
                const cleaned = String(val).replace(/[^0-9.-]/g, '');
                return parseInt(cleaned) || 0;
            };

            const itemsToCreate = [];
            for (let i = headerRowIndex + 1; i < rows.length; i++) {
                const r = rows[i];
                if (!r || r.length === 0) continue;

                // Extract name
                const rawName = colMap.name !== -1 ? r[colMap.name] : (r[1] || r[2] || '');
                const name = String(rawName || '').trim();
                if (!name || name === '품명' || name === '예시 데이터') continue;

                // Extract item_code
                const rawCode = colMap.code !== -1 ? r[colMap.code] : '';
                const code = rawCode ? String(rawCode).trim() : null;

                // Extract item_type
                const rawType = colMap.type !== -1 ? String(r[colMap.type] || '').trim().toLowerCase() : 'part';
                let itemType = 'part';
                if (rawType.includes('완') || rawType.includes('prod') || rawType === '제품' || rawType === '완제품') {
                    itemType = 'product';
                }

                // Extract spec, category, unit, location, note
                const spec = colMap.spec !== -1 && r[colMap.spec] !== undefined ? String(r[colMap.spec]).trim() : '';
                const category = colMap.category !== -1 && r[colMap.category] ? String(r[colMap.category]).trim() : (itemType === 'product' ? '완제품' : '원자재');
                const unit = colMap.unit !== -1 && r[colMap.unit] ? String(r[colMap.unit]).trim() : 'EA';
                const location = colMap.location !== -1 && r[colMap.location] !== undefined ? String(r[colMap.location]).trim() : '';
                const note = colMap.note !== -1 && r[colMap.note] !== undefined ? String(r[colMap.note]).trim() : '';

                // Extract numbers
                const unitPrice = colMap.price !== -1 ? parseNum(r[colMap.price]) : 0;
                const currentStock = colMap.stock !== -1 ? parseNum(r[colMap.stock]) : 0;
                const safetyStock = colMap.safety !== -1 ? parseNum(r[colMap.safety]) : 0;

                itemsToCreate.push({
                    item_code: code,
                    item_type: itemType,
                    name: name,
                    spec: spec || null,
                    category: category || '일반',
                    unit: unit || 'EA',
                    location: location || null,
                    unit_price: unitPrice,
                    current_stock: currentStock,
                    safety_stock: safetyStock,
                    note: note || null
                });
            }

            if (itemsToCreate.length === 0) {
                throw new Error('엑셀 파일에서 등록 가능한 품목 데이터를 찾지 못했습니다. 품명 열이 올바르게 입력되어 있는지 확인해 주세요.');
            }

            // Execute Batch Bulk Registration
            await apiRequest('/api/items/bulk', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(itemsToCreate)
            });

            // Also synchronize with client storage directly
            storageService.saveItemsBulk(itemsToCreate);

            closeModal('excelImportModal');

            await Swal.fire({
                icon: 'success',
                title: '엑셀 일괄 등록 완료!',
                html: `
                    <div class="text-xs text-left space-y-1 mt-2">
                        <p class="text-sm font-bold text-teal-700">총 <b>${itemsToCreate.length}개</b> 품목이 성공적으로 등록되었습니다.</p>
                        <p class="text-slate-500">품목 마스터 및 초기 재고 수량이 시스템에 정상 반영되었습니다.</p>
                    </div>
                `,
                confirmButtonColor: '#0d9488'
            });

            preloadItemOptions();
            loadItems();
            if (currentActiveTab === 'dashboard') loadDashboard();

        } catch (err) {
            Swal.fire({
                icon: 'error',
                title: '엑셀 일괄 등록 오류',
                text: err.message,
                confirmButtonColor: '#e11d48'
            });
        }
    };
    reader.readAsArrayBuffer(file);
}

// Full Excel Backup
async function downloadAllDataExcel() {
    try {
        Swal.fire({
            title: '엑셀 백업 파일 생성 중...',
            text: '잠시만 기다려주세요.',
            allowOutsideClick: false,
            didOpen: () => Swal.showLoading()
        });

        const [{ data: items }, { data: txs }, { data: monthly }] = await Promise.all([
            apiRequest('/api/items'),
            apiRequest('/api/transactions'),
            apiRequest('/api/statistics/monthly')
        ]);

        const wb = XLSX.utils.book_new();

        // 1. Items Sheet
        const itemsData = [
            ["품목코드", "구분", "카테고리", "품명", "규격/사양", "단위", "적재위치", "단가(원)", "현재고", "안전재고", "비고"]
        ];
        (items || []).forEach(i => {
            itemsData.push([
                i.item_code,
                i.item_type === 'product' ? '완제품' : '생산부품',
                i.category,
                i.name,
                i.spec,
                i.unit,
                i.location,
                i.unit_price,
                i.current_stock,
                i.safety_stock,
                i.note
            ]);
        });
        const wsItems = XLSX.utils.aoa_to_sheet(itemsData);
        XLSX.utils.book_append_sheet(wb, wsItems, "품목마스터");

        // 2. Transactions Sheet
        const txData = [
            ["일시", "거래구분", "세부유형", "품목코드", "품명", "구분", "규격", "수량", "단위", "LOT번호", "거래처/출하처", "담당자", "비고"]
        ];
        (txs || []).forEach(t => {
            txData.push([
                t.timestamp,
                t.tx_type === 'in' ? '입고' : '출고',
                t.sub_type,
                t.item_code,
                t.item_name,
                t.item_type === 'product' ? '완제품' : '생산부품',
                t.item_spec,
                t.quantity,
                t.unit,
                t.lot_number,
                t.company_name,
                t.worker,
                t.note
            ]);
        });
        const wsTx = XLSX.utils.aoa_to_sheet(txData);
        XLSX.utils.book_append_sheet(wb, wsTx, "입출고수불부");

        // 3. Monthly Sheet
        const monthlyData = [
            ["기준월", "품목코드", "품명", "구분", "규격", "월간총입고", "월간총출고", "현재고", "단위"]
        ];
        (monthly || []).forEach(m => {
            monthlyData.push([
                m.month,
                m.item_code,
                m.item_name,
                m.item_type === 'product' ? '완제품' : '생산부품',
                m.spec,
                m.total_in,
                m.total_out,
                m.current_stock,
                m.unit
            ]);
        });
        const wsMonthly = XLSX.utils.aoa_to_sheet(monthlyData);
        XLSX.utils.book_append_sheet(wb, wsMonthly, "월별집계");

        const todayStr = new Date().toISOString().split('T')[0];
        XLSX.writeFile(wb, `스마트재고관리_데이터백업_${todayStr}.xlsx`);
        Swal.close();

    } catch (err) {
        Swal.fire('다운로드 오류', '엑셀 백업 생성 중 문제가 발생했습니다.', 'error');
    }
}

function exportItemsExcel() {
    const itemsData = [
        ["품목코드", "구분", "카테고리", "품명", "규격/사양", "단위", "적재위치", "단가(원)", "현재고", "안전재고", "비고"]
    ];
    cachedItems.forEach(i => {
        itemsData.push([
            i.item_code,
            i.item_type === 'product' ? '완제품' : '생산부품',
            i.category,
            i.name,
            i.spec,
            i.unit,
            i.location,
            i.unit_price,
            i.current_stock,
            i.safety_stock,
            i.note
        ]);
    });
    const ws = XLSX.utils.aoa_to_sheet(itemsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "품목목록");
    XLSX.writeFile(wb, `품목마스터_${new Date().toISOString().split('T')[0]}.xlsx`);
}

function exportTransactionsExcel() {
    const txData = [
        ["일시", "거래구분", "세부유형", "품목코드", "품명", "구분", "규격", "수량", "단위", "LOT번호", "거래처/출하처", "담당자", "비고"]
    ];
    cachedTransactions.forEach(t => {
        txData.push([
            t.timestamp,
            t.tx_type === 'in' ? '입고' : '출고',
            t.sub_type,
            t.item_code,
            t.item_name,
            t.item_type === 'product' ? '완제품' : '생산부품',
            t.item_spec,
            t.quantity,
            t.unit,
            t.lot_number,
            t.company_name,
            t.worker,
            t.note
        ]);
    });
    const ws = XLSX.utils.aoa_to_sheet(txData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "수불부");
    XLSX.writeFile(wb, `입출고수불부_${new Date().toISOString().split('T')[0]}.xlsx`);
}

async function exportMonthlyStatsExcel() {
    const year = parseInt(document.getElementById('monthly-year-select')?.value) || 2026;
    const { data: stats } = await apiRequest(`/api/statistics/monthly?year=${year}`);

    const data = [
        ["기준월", "품목코드", "품명", "구분", "규격", "월간총입고", "월간총출고", "현재고", "단위"]
    ];
    (stats || []).forEach(m => {
        data.push([
            m.month,
            m.item_code,
            m.item_name,
            m.item_type === 'product' ? '완제품' : '생산부품',
            m.spec,
            m.total_in,
            m.total_out,
            m.current_stock,
            m.unit
        ]);
    });

    const ws = XLSX.utils.aoa_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `${year}년_월별집계`);
    XLSX.writeFile(wb, `월별통계보고서_${year}년.xlsx`);
}

// ==============================================================================
// 10. 전체 데이터 백업 및 복원 (BACKUP & RESTORE)
// ==============================================================================

let loadedBackupData = null;

function openBackupModal() {
    loadedBackupData = null;
    const fileInput = document.getElementById('backupFileInput');
    if (fileInput) fileInput.value = '';
    const previewBox = document.getElementById('backupFilePreviewBox');
    if (previewBox) previewBox.classList.add('hidden');
    openModal('backupModal');
}

// 1. Download Full JSON Backup (100% Client-Side Safe)
async function downloadFullJsonBackup() {
    try {
        Swal.fire({
            title: '백업 파일 생성 중...',
            text: '잠시만 기다려주세요.',
            allowOutsideClick: false,
            didOpen: () => Swal.showLoading()
        });

        const { data: backupJson } = await apiRequest('/api/backup/export');

        const jsonStr = JSON.stringify(backupJson, null, 2);
        const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        const nowStr = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        a.href = url;
        a.download = `inventory_backup_${nowStr}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        const counts = backupJson.counts || {
            items: (backupJson.items || []).length,
            transactions: (backupJson.transactions || []).length,
            boms: (backupJson.boms || []).length,
            notices: (backupJson.notices || []).length
        };

        Swal.fire({
            icon: 'success',
            title: '백업 파일 다운로드 완료',
            html: `
                <div class="text-xs text-left space-y-1">
                    <p><b>품목 수:</b> ${counts.items}건</p>
                    <p><b>입출고 이력:</b> ${counts.transactions}건</p>
                    <p><b>BOM 구성:</b> ${counts.boms}건</p>
                    <p><b>현장 메모:</b> ${counts.notices}건</p>
                </div>
            `,
            timer: 2500,
            showConfirmButton: false
        });

    } catch (err) {
        Swal.fire('백업 오류', err.message, 'error');
    }
}

// 2. Download Raw SQLite Database File
function downloadRawSqliteDb() {
    window.location.href = '/api/backup/download-db';
}

// 3. Handle File Selection for Restore
function handleBackupFileSelect(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const data = JSON.parse(e.target.result);
            if (!data || !Array.isArray(data.items)) {
                throw new Error('유효한 재고관리 백업 파일(.json) 형식이 아닙니다.');
            }

            loadedBackupData = data;

            const previewBox = document.getElementById('backupFilePreviewBox');
            document.getElementById('backupPreviewTime').innerText = data.exported_at || new Date().toLocaleString('ko-KR');
            document.getElementById('backupPreviewItems').innerText = `${(data.items || []).length}건`;
            document.getElementById('backupPreviewTxs').innerText = `${(data.transactions || []).length}건`;
            document.getElementById('backupPreviewBoms').innerText = `${(data.boms || []).length}건`;
            document.getElementById('backupPreviewNotices').innerText = `${(data.notices || []).length}건`;

            previewBox.classList.remove('hidden');

        } catch (err) {
            Swal.fire('파일 읽기 오류', err.message, 'error');
            event.target.value = '';
        }
    };
    reader.readAsText(file);
}

// 4. Execute Restore
async function executeBackupRestore() {
    if (!loadedBackupData) {
        Swal.fire('파일 선택', '복원할 백업 파일(.json)을 먼저 선택해주세요.', 'warning');
        return;
    }

    const mode = document.querySelector('input[name="restoreMode"]:checked')?.value || 'overwrite';
    const isOverwrite = mode === 'overwrite';

    const confirmTitle = isOverwrite ? '전체 덮어쓰기 복원 확인' : '데이터 병합 복원 확인';
    const confirmHtml = isOverwrite
        ? `<div class="text-xs text-left space-y-2">
            <p class="text-rose-600 font-bold">⚠️ 주의: 현재 등록된 모든 품목 및 입출고 내역이 백업 파일 시점으로 완전히 대체됩니다.</p>
            <p>백업 파일에 포함된 <b>${loadedBackupData.items?.length || 0}개 품목</b> 및 <b>${loadedBackupData.transactions?.length || 0}개 입출고 이력</b>으로 복원하시겠습니까?</p>
           </div>`
        : `<div class="text-xs text-left space-y-2">
            <p>현재 데이터를 유지하면서 백업 파일의 품목 및 이력을 추가 병합합니다. 진행하시겠습니까?</p>
           </div>`;

    const result = await Swal.fire({
        title: confirmTitle,
        html: confirmHtml,
        icon: isOverwrite ? 'warning' : 'question',
        showCancelButton: true,
        confirmButtonColor: isOverwrite ? '#e11d48' : '#0d9488',
        cancelButtonColor: '#64748b',
        confirmButtonText: isOverwrite ? '네, 전체 덮어써서 복원합니다' : '네, 병합 복원합니다',
        cancelButtonText: '취소'
    });

    if (!result.isConfirmed) return;

    try {
        Swal.fire({
            title: '데이터 복원 적용 중...',
            text: '데이터를 분석하고 데이터베이스에 적용하고 있습니다.',
            allowOutsideClick: false,
            didOpen: () => Swal.showLoading()
        });

        const { data: resData } = await apiRequest('/api/backup/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                mode: mode,
                data: loadedBackupData
            })
        });

        closeModal('backupModal');

        await Swal.fire({
            icon: 'success',
            title: '복원 완료!',
            text: resData.message || '데이터가 성공적으로 복원되었습니다.',
            confirmButtonColor: '#0d9488'
        });

        preloadItemOptions();
        refreshCurrentTab();

    } catch (err) {
        Swal.fire('복원 오류', err.message, 'error');
    }
}
