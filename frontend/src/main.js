// 前端界面逻辑
import './style.css';

// 注入的前端绑定方法(由构建工具自动生成)
import { RunMatch, SelectFile, SelectAttachFile, GenerateInvoice, SelectSavePath, ImportInvoiceDetail, SelectDir, RunImgConvert, SaveEmailConfig, LoadEmailConfig, SendEmail, EmailPreset, SaveFixedConfig, LoadFixedConfig, CleanTaxID, FindInvoiceTemplate, DownloadBackgroundImage, Version, CheckUpdate, GetUpdateConfig, SaveUpdateConfig, StartUpdate } from '../wailsjs/go/main/App';
import { EventsOn } from '../wailsjs/runtime/runtime';

const $ = (id) => document.getElementById(id);

const LIGHT_THEME = {
    background: '#f5f6f2',
    card_color: '#ffffff',
    text_color: '#182723',
    accent_color: '#1a5c50',
    dark_mode: false,
    blur: 10,
    opacity: 75,
};

const ready = { match: true, invoice: false, img: true, email: false, theme: false, about: false };
const pending = new Map();
let updateHandoff = false;
let updateDownloading = false;
let nativeDialogOpen = false;
let upInfo = null;
let updateListenerReady = false;

function iconHTML(name) {
    return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function renderResult(id, kind, title, summary = '', lines = []) {
    const host = $(id);
    if (!host) return;
    host.hidden = false;
    host.classList.remove('hidden');
    host.dataset.kind = kind;
    host.replaceChildren();
    const copy = document.createElement('div');
    copy.className = 'result-copy';
    copy.setAttribute('role', 'status');
    copy.setAttribute('aria-live', 'polite');
    const head = document.createElement('strong');
    head.className = 'clip';
    head.textContent = head.title = title;
    const sub = document.createElement('span');
    sub.className = 'clip small';
    sub.textContent = sub.title = summary;
    copy.append(head, sub);
    host.append(copy);
    if (summary || lines.length) {
        const d = document.createElement('details');
        d.className = 'result-details';
        const s = document.createElement('summary');
        s.textContent = '查看详情';
        const pre = document.createElement('pre');
        pre.className = 'result-detail-body';
        pre.textContent = [title, summary, ...lines].filter(Boolean).join('\n');
        d.append(s, pre);
        host.append(d);
        d.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                d.open = false;
                s.focus();
            }
        });
    }
}

function validUpdate() {
    return !!(upInfo && !upInfo.error && upInfo.has_update && upInfo.url && upInfo.url.trim());
}

function syncLocks() {
    for (const key of ['match', 'invoice', 'img', 'email', 'theme', 'about']) {
        const panel = $(`tab-${key}`);
        if (!panel) continue;
        const locked = !ready[key] || pending.has(key) || (key === 'about' && updateHandoff);
        panel.setAttribute('aria-busy', String(locked));
        panel.querySelectorAll('button,input,select,textarea').forEach((el) => {
            if (el.closest('.result-details')) return;
            el.disabled = locked || el.hasAttribute('data-permanent-disabled');
        });
        if (key === 'invoice') {
            const delSel = $('btnInvoiceDelSel');
            if (delSel) delSel.disabled = locked || !panel.querySelector('tbody tr.sel');
        }
        if (key === 'about') {
            const btnUpdate = $('btnUpdate');
            if (btnUpdate) btnUpdate.disabled = locked || !validUpdate();
        }
    }
}

async function withBusy(key, action) {
    if (!ready[key] || pending.has(key) || (key === 'about' && updateHandoff)) return;
    pending.set(key, true);
    try {
        syncLocks();
        return await action();
    } finally {
        pending.delete(key);
        syncLocks();
    }
}

async function nativeDialog(action) {
    if (nativeDialogOpen) return '';
    nativeDialogOpen = true;
    try {
        return await action();
    } finally {
        nativeDialogOpen = false;
    }
}

// ================= 标签页切换 =================
const panelScrollState = new Map();

function capturePanelScroll(panel) {
    if (!panel) return;
    const w = panel.querySelector('.workspace');
    const tw = panel.querySelector('.table-wrap');
    panelScrollState.set(panel.id, {
        wTop: w ? w.scrollTop : 0,
        wLeft: w ? w.scrollLeft : 0,
        twTop: tw ? tw.scrollTop : 0,
        twLeft: tw ? tw.scrollLeft : 0,
    });
}

function restorePanelScroll(panel) {
    if (!panel) return;
    const st = panelScrollState.get(panel.id);
    if (!st) return;
    const w = panel.querySelector('.workspace');
    const tw = panel.querySelector('.table-wrap');
    if (w) {
        w.scrollTop = st.wTop;
        w.scrollLeft = st.wLeft;
    }
    if (tw) {
        tw.scrollTop = st.twTop;
        tw.scrollLeft = st.twLeft;
    }
}

function activateTab(name, focus) {
    const tabs = Array.from(document.querySelectorAll('.tab[data-tab]'));
    const target = tabs.find((tab) => tab.dataset.tab === name);
    if (!target) return;
    capturePanelScroll(document.querySelector('.panel.active'));
    tabs.forEach((tab) => {
        const active = tab === target;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
        const panel = $(`tab-${tab.dataset.tab}`);
        if (panel) {
            panel.classList.toggle('active', active);
            panel.hidden = !active;
        }
    });
    restorePanelScroll($(`tab-${target.dataset.tab}`));
    if (focus) target.focus();
}

const tabButtons = Array.from(document.querySelectorAll('.tab[data-tab]'));
tabButtons.forEach((tab, index) => {
    tab.addEventListener('click', () => activateTab(tab.dataset.tab, false));
    tab.addEventListener('keydown', (event) => {
        let targetIndex = -1;
        if (event.key === 'ArrowLeft') targetIndex = (index - 1 + tabButtons.length) % tabButtons.length;
        else if (event.key === 'ArrowRight') targetIndex = (index + 1) % tabButtons.length;
        else if (event.key === 'Home') targetIndex = 0;
        else if (event.key === 'End') targetIndex = tabButtons.length - 1;
        if (targetIndex < 0) return;
        event.preventDefault();
        activateTab(tabButtons[targetIndex].dataset.tab, true);
    });
});

// ================= 表格核对 =================
let mapSeq = 0;
function addMapRow() {
    if (!ready.match || pending.has('match')) return;
    const div = document.createElement('div');
    div.className = 'mapping maprow';
    const src = document.createElement('input');
    src.className = 'm-src clip';
    src.placeholder = '源列';
    src.setAttribute('aria-label', '回填映射的源列');
    const arrow = document.createElement('span');
    arrow.className = 'muted';
    arrow.innerHTML = iconHTML('arrow');
    const tgt = document.createElement('input');
    tgt.className = 'm-tgt clip';
    tgt.placeholder = '目标列';
    tgt.setAttribute('aria-label', '回填映射的目标列');
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'square text-button danger';
    del.setAttribute('aria-label', '删除此映射');
    del.title = '删除此映射';
    del.innerHTML = iconHTML('trash');
    del.addEventListener('click', () => {
        if (!ready.match || pending.has('match')) return;
        const next = div.nextElementSibling || div.previousElementSibling;
        div.remove();
        const focusTarget = next ? next.querySelector('.m-src') : $('btnMapAdd');
        if (focusTarget) focusTarget.focus();
    });
    div.append(src, arrow, tgt, del);
    $('mapRows').appendChild(div);
    mapSeq += 1;
}
window.addMapRow = addMapRow;
addMapRow();
addMapRow();

async function pickFile(kind) {
    if (!ready.match || pending.has('match')) return;
    return withBusy('match', async () => {
        try {
            const path = await nativeDialog(() => SelectFile());
            if (path) {
                const input = $(kind === 'src' ? 'srcPath' : 'tgtPath');
                input.value = path;
                input.title = path;
            }
        } catch (e) {
            alert('选择文件失败: ' + e);
        }
    });
}
window.pickFile = pickFile;

async function runMatch() {
    if (!ready.match || pending.has('match')) return;
    return withBusy('match', async () => {
        try {
            const src = $('srcPath').value.trim();
            const tgt = $('tgtPath').value.trim();
            if (!src || !tgt) {
                alert('请选择源表和目标表');
                return;
            }
            const fillMap = [];
            document.querySelectorAll('.maprow').forEach((r) => {
                const s = r.querySelector('.m-src').value.trim();
                const t = r.querySelector('.m-tgt').value.trim();
                if (s && t) fillMap.push([s, t]);
            });
            if (!fillMap.length) {
                alert('请至少填一个回填映射');
                return;
            }
            renderResult('result', 'busy', '核对中…', '正在读取表头并核对键列。');
            const res = await RunMatch(
                src, tgt,
                $('srcKey').value.trim(), $('tgtKey').value.trim(),
                fillMap, $('skuCol').value.trim() || '', $('rmkCol').value.trim() || '',
                $('skipExisting').checked,
            );
            const notFound = res.notfound || [];
            const lines = [];
            if (notFound.length) {
                lines.push(`未匹配键（前 20 个）：${notFound.slice(0, 20).join('、')}`);
                if (notFound.length > 20) lines.push(`仅展示前 20 个，其余 ${notFound.length - 20} 个未列出。`);
            }
            const matched = res.matched != null ? res.matched : 0;
            const multi = res.multi != null ? res.multi : 0;
            renderResult(
                'result',
                notFound.length ? 'warn' : 'ok',
                `匹配 ${matched} · 多规格 ${multi} · 未匹配 ${notFound.length}`,
                `输出：${res.out_path || ''}`,
                lines,
            );
        } catch (e) {
            renderResult('result', 'err', '核对失败', String(e));
        }
    });
}
window.runMatch = runMatch;

// ================= 发票处理 =================
function emptyRow() {
    return {
        invoice_type: '普通发票', tax_included: '是', buyer: '', tax_id: '',
        is_natural: '', qty: '', amount: '', remark: '', item_name: '', tax_code: '', unit: '', tax_rate: '',
    };
}
let invRows = [emptyRow()];

const INV_TYPES = ['普通发票', '增值税专用发票'];
const TAX_INCS = ['是', '否'];

let fixedOptions = {
    invoice_type: ['普通发票', '增值税专用发票'],
    tax_included: ['是', '否'],
    item_name: [], tax_code: [], unit: [], tax_rate: [],
};

const FIXED_IDS = {
    invoice_type: 'invType',
    tax_included: 'invTaxInc',
    item_name: 'invItem',
    tax_code: 'invCode',
    unit: 'invUnit',
    tax_rate: 'invRate',
};

const INV_COL_LABELS = {
    invoice_type: '发票类型', tax_included: '含税', item_name: '项目名称',
    is_natural: '自然人', buyer: '购买方名称', tax_id: '税号',
    unit: '单位', qty: '数量', amount: '金额', tax_rate: '税率', remark: '备注',
};

const invoiceCols = [
    ['invoice_type', 'cell-invoice_type'], ['tax_included', 'cell-tax_included'],
    ['item_name', 'cell-item_name'], ['is_natural', 'cell-natural'], ['buyer', 'cell-buyer'],
    ['tax_id', 'cell-taxid'], ['unit', 'cell-unit'], ['qty', 'cell-qty'],
    ['amount', 'cell-amount'], ['tax_rate', 'cell-tax_rate'], ['remark', 'cell-remark'],
];

function invRender() {
    const body = document.querySelector('#invTable tbody');
    if (!body) return;
    body.replaceChildren();
    invRows.forEach((r, i) => {
        const tr = document.createElement('tr');
        tr.dataset.index = String(i);
        tr.setAttribute('aria-selected', 'false');
        const seq = document.createElement('td');
        seq.className = 'idx seq mono';
        seq.textContent = String(i + 1).padStart(3, '0');
        tr.append(seq);
        for (const [field, cls] of invoiceCols) {
            const td = document.createElement('td');
            if (field === 'buyer') td.classList.add('buyer');
            const isSelect = field === 'is_natural' || Object.prototype.hasOwnProperty.call(fixedOptions, field);
            const el = document.createElement(isSelect ? 'select' : 'input');
            el.className = cls;
            if (isSelect) {
                const values = field === 'is_natural' ? ['是', '否'] : (fixedOptions[field] || []);
                const blank = new Option('—', '', false, !r[field]);
                if (field === 'is_natural') el.add(blank);
                values.forEach((v) => el.add(new Option(v, v, false, v === r[field])));
                if (field !== 'is_natural') el.add(blank);
            } else {
                el.value = r[field] || '';
                el.classList.add('clip');
                if (field === 'tax_id') el.classList.add('mono');
                if (field === 'buyer' || field === 'amount') el.placeholder = '必填';
                else if (field === 'tax_id') el.placeholder = '税号';
                else if (field === 'qty') el.placeholder = '数量';
                else if (field === 'remark') el.placeholder = '备注';
            }
            el.title = el.value;
            el.setAttribute('aria-label', `第 ${i + 1} 行 ${INV_COL_LABELS[field]}`);
            el.addEventListener(isSelect ? 'change' : 'input', () => {
                el.title = el.value;
            });
            if (field === 'qty' || field === 'amount') {
                td.classList.add('num');
                el.classList.add('num');
                el.inputMode = 'decimal';
            }
            if (field === 'amount') td.classList.add('amount');
            td.append(el);
            tr.append(td);
        }
        const ops = document.createElement('td');
        ops.className = 'delete';
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'del square text-button danger';
        del.innerHTML = iconHTML('trash');
        del.title = `删除第 ${i + 1} 行`;
        del.setAttribute('aria-label', `删除第 ${i + 1} 行`);
        del.addEventListener('click', (e) => {
            e.stopPropagation();
            invDelRow(i);
        });
        ops.append(del);
        tr.append(ops);
        const selectRow = () => {
            body.querySelectorAll('tr').forEach((x) => {
                const yes = x === tr;
                x.classList.toggle('sel', yes);
                x.setAttribute('aria-selected', String(yes));
            });
            syncLocks();
        };
        tr.addEventListener('click', selectRow);
        tr.addEventListener('focusin', selectRow);
        body.append(tr);
    });
    const count = $('invoiceCount');
    if (count) count.textContent = `${invRows.length} 行明细`;
    syncLocks();
}

function invCollect() {
    document.querySelectorAll('#invTable tbody tr').forEach((tr, i) => {
        if (invRows[i]) {
            invRows[i].invoice_type = tr.querySelector('.cell-invoice_type') ? tr.querySelector('.cell-invoice_type').value : invRows[i].invoice_type;
            invRows[i].tax_included = tr.querySelector('.cell-tax_included') ? tr.querySelector('.cell-tax_included').value : invRows[i].tax_included;
            invRows[i].item_name = tr.querySelector('.cell-item_name') ? tr.querySelector('.cell-item_name').value : invRows[i].item_name;
            invRows[i].tax_code = $('invCode').value || invRows[i].tax_code; // 税收编码用固定内容(批量一致)
            invRows[i].unit = tr.querySelector('.cell-unit') ? tr.querySelector('.cell-unit').value : invRows[i].unit;
            invRows[i].tax_rate = tr.querySelector('.cell-tax_rate') ? tr.querySelector('.cell-tax_rate').value : invRows[i].tax_rate;
            invRows[i].buyer = tr.querySelector('.cell-buyer').value.trim();
            invRows[i].tax_id = tr.querySelector('.cell-taxid').value.trim();
            invRows[i].is_natural = tr.querySelector('.cell-natural').value;
            invRows[i].qty = tr.querySelector('.cell-qty').value.trim();
            invRows[i].amount = tr.querySelector('.cell-amount').value.trim();
            invRows[i].remark = tr.querySelector('.cell-remark').value.trim();
        }
    });
}

// 批量粘贴功能(严格按旧版逻辑)
function cleanCell(s) {
    return String(s == null ? '' : s)
        .replace(/[​‌‍﻿　]/g, '')
        .replace(/[¥￥$€]/g, '')
        .stripQ()
        .trim();
}
String.prototype.stripQ = function () { return this.replace(/^["'""]+|["'""]+$/g, ''); };

function looksLikeNumber(s) {
    if (s === '') return false;
    const s2 = String(s).replace(/[,，\-]/g, '').replace(/\s+/g, '');
    if (s2 === '') return false;
    return !isNaN(Number(s2));
}

document.addEventListener('paste', (e) => {
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) return;
    const invPanel = $('tab-invoice');
    if (!invPanel || !invPanel.classList.contains('active')) return;
    if (!ready.invoice || pending.has('invoice')) return;
    e.preventDefault();
    let txt = '';
    try { txt = (e.clipboardData || window.clipboardData).getData('text'); } catch (err) { return; }
    if (!txt) return;
    invCollect();

    const rawRows = txt.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const rows = [];
    for (const r of rawRows) {
        const rr = r.split('\t').map(cleanCell);
        while (rr.length && rr[rr.length - 1] === '') rr.pop();
        if (rr.some((c) => c !== '')) rows.push(rr);
    }
    if (!rows.length) return;

    const startRow = 0;
    const keyCols = ['invoice_type', 'tax_included', 'buyer', 'tax_id', 'is_natural', 'qty', 'amount', 'remark'];
    const ncols = Math.max(...rows.map((r) => r.length));
    let startKey;

    if (ncols === 2 && rows.every((r) => r.every((c) => c === '' || looksLikeNumber(c)))) {
        const dec = [false, false];
        for (const r of rows) {
            for (let j = 0; j < 2; j++) {
                if (r[j] && r[j].includes('.')) dec[j] = true;
            }
        }
        startKey = (dec[0] && !dec[1]) ? 6 : 5;
    } else if (ncols >= 2) {
        startKey = 2;
    } else if (rows.every((r) => r.every((c) => c === '' || looksLikeNumber(c)))) {
        const hasDec = rows.some((r) => r[0] && r[0].includes('.'));
        if (hasDec) {
            startKey = 6;
        } else {
            let maxDigits = 0;
            for (const r of rows) {
                const d = String(r[0]).replace(/\D/g, '');
                if (d) maxDigits = Math.max(maxDigits, d.length);
            }
            startKey = maxDigits > 4 ? 7 : 5;
        }
    } else {
        startKey = 2;
    }

    const need = startRow + rows.length;
    while (invRows.length < need) {
        invRows.push({
            invoice_type: $('invType').value, tax_included: $('invTaxInc').value,
            buyer: '', tax_id: '', is_natural: '', qty: '', amount: '', remark: '',
            item_name: '', tax_code: '', unit: '', tax_rate: '',
        });
    }

    let filled = 0;
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        for (let j = 0; j < row.length; j++) {
            const k = startKey + j;
            if (k >= keyCols.length) break;
            const idx = startRow + i;
            const val = row[j];
            if (!val) continue;
            const key = keyCols[k];
            if (key === 'is_natural') {
                invRows[idx][key] = val === '是' ? '是' : '';
            } else if (key === 'tax_id') {
                invRows[idx][key] = val.replace(/[^0-9A-Za-z]/g, '');
            } else {
                invRows[idx][key] = val;
            }
            filled++;
        }
    }
    invRender();
    if (filled) alert(`已粘贴 ${rows.length} 行`);
});

function invClearCol() {
    if (!ready.invoice || pending.has('invoice')) return;
    const col = $('invClearCol').value;
    const keyMap = {
        '发票类型': 'invoice_type', '含税': 'tax_included', '名称': 'buyer',
        '税号': 'tax_id', '自然人': 'is_natural', '数量': 'qty', '金额': 'amount', '备注': 'remark',
    };
    const key = keyMap[col];
    if (!key) return;
    if (!confirm(`清空「${col}」列所有行的数据？`)) return;
    invCollect();
    invRows.forEach((r) => { r[key] = ''; });
    invRender();
    alert(`已清空「${col}」列`);
}
window.invClearCol = invClearCol;

function invAddRow() {
    if (!ready.invoice || pending.has('invoice')) return;
    invCollect();
    invRows.push({
        invoice_type: $('invType').value, tax_included: $('invTaxInc').value,
        buyer: '', tax_id: '', is_natural: '', qty: '', amount: '', remark: '',
        item_name: '', tax_code: '', unit: '', tax_rate: '',
    });
    invRender();
    const rows = document.querySelectorAll('#invTable tbody tr');
    const last = rows[rows.length - 1];
    const buyer = last ? last.querySelector('.cell-buyer') : null;
    if (buyer) buyer.focus();
}
window.invAddRow = invAddRow;

function invDelRow(i) {
    if (!ready.invoice || pending.has('invoice')) return;
    invCollect();
    invRows.splice(i, 1);
    if (!invRows.length) invRows.push(emptyRow());
    invRender();
    const rows = document.querySelectorAll('#invTable tbody tr');
    const row = rows[Math.min(i, rows.length - 1)];
    const btn = row ? row.querySelector('.delete button') : $('btnInvoiceAdd');
    if (btn) btn.focus();
}
window.invDelRow = invDelRow;

function invDelSel() {
    if (!ready.invoice || pending.has('invoice')) return;
    const tr = document.querySelector('#invTable tbody tr.sel');
    if (!tr) { alert('请先点选一行'); return; }
    const idx = [...tr.parentElement.children].indexOf(tr);
    invCollect();
    invRows.splice(idx, 1);
    if (!invRows.length) invRows.push(emptyRow());
    invRender();
    const rows = document.querySelectorAll('#invTable tbody tr');
    const row = rows[Math.min(idx, rows.length - 1)];
    const btn = row ? row.querySelector('.delete button') : $('btnInvoiceAdd');
    if (btn) btn.focus();
}
window.invDelSel = invDelSel;

function invClear() {
    if (!ready.invoice || pending.has('invoice')) return;
    if (!confirm('清空全部发票？')) return;
    invRows = [{
        invoice_type: $('invType').value, tax_included: $('invTaxInc').value,
        buyer: '', tax_id: '', is_natural: '', qty: '', amount: '', remark: '',
        item_name: '', tax_code: '', unit: '', tax_rate: '',
    }];
    invRender();
}
window.invClear = invClear;

function setTemplateState(text) {
    const el = $('templateState');
    if (!el) return;
    el.textContent = text;
    el.title = text;
}

async function pickTemplate() {
    if (!ready.invoice || pending.has('invoice')) return;
    return withBusy('invoice', async () => {
        try {
            const path = await nativeDialog(() => SelectFile());
            if (path) {
                const input = $('invTpl');
                input.value = path;
                input.title = path;
                setTemplateState('手动选择');
            }
        } catch (e) {
            alert('选择模板失败: ' + e);
        }
    });
}
window.pickTemplate = pickTemplate;

function fillSelect(id, opts, cur) {
    const sel = $(id);
    if (!sel) return;
    sel.replaceChildren();
    (opts || []).forEach((t) => sel.add(new Option(t, t)));
    sel.add(new Option('—', '', false, !cur));
    if (cur) sel.value = cur;
    sel.title = sel.value;
}

function invRefreshFixed(values) {
    for (const [key, id] of Object.entries(FIXED_IDS)) {
        fillSelect(id, fixedOptions[key], values[key] || '');
    }
    invRender();
}

async function invLoadFixed() {
    try {
        let loaded = false;
        try {
            const cfg = await LoadFixedConfig();
            if (cfg) {
                if (cfg.options) {
                    for (const k of ['invoice_type', 'tax_included', 'item_name', 'tax_code', 'unit', 'tax_rate']) {
                        if (cfg.options[k] && cfg.options[k].length) fixedOptions[k] = cfg.options[k];
                    }
                }
                const values = {
                    invoice_type: cfg.invoice_type || fixedOptions.invoice_type[0] || '',
                    tax_included: cfg.tax_included || '是',
                    item_name: cfg.item_name || '',
                    tax_code: cfg.tax_code || '',
                    unit: cfg.unit || '',
                    tax_rate: cfg.tax_rate || '',
                };
                invRefreshFixed(values);
                loaded = true;
            }
        } catch (e) {
            renderResult('invResult', 'warn', '固定内容读取失败', '已使用界面默认选项，可继续编辑后重新保存。');
        }
        if (!loaded) {
            invRefreshFixed({
                invoice_type: fixedOptions.invoice_type[0] || '',
                tax_included: '是', item_name: '', tax_code: '', unit: '', tax_rate: '',
            });
        }
        try {
            const tpl = await FindInvoiceTemplate();
            if (tpl) {
                const input = $('invTpl');
                input.value = tpl;
                input.title = tpl;
                setTemplateState('自动识别');
            }
        } catch (e) { /* 忽略 */ }
    } finally {
        ready.invoice = true;
        syncLocks();
    }
}
window.invLoadFixed = invLoadFixed;

function invApplyOpts() {
    if (!ready.invoice || pending.has('invoice')) return;
    const txt = $('invOpts').value.trim();
    const keyMap = {
        '发票类型': 'invoice_type', '含税': 'tax_included', '项目名称': 'item_name',
        '税收编码': 'tax_code', '单位': 'unit', '税率': 'tax_rate',
        'invoice_type': 'invoice_type', 'tax_included': 'tax_included', 'item_name': 'item_name',
        'tax_code': 'tax_code', 'unit': 'unit', 'tax_rate': 'tax_rate',
    };
    invCollect();
    const values = {};
    for (const [key, id] of Object.entries(FIXED_IDS)) values[key] = $(id).value;
    if (txt) {
        txt.split(/\s+/).forEach((pair) => {
            const eq = pair.indexOf('=');
            if (eq < 0) return;
            const k = keyMap[pair.slice(0, eq).trim()];
            const vals = pair.slice(eq + 1).split(/[,，]/).map((s) => s.trim()).filter((s) => s);
            if (k && vals.length) fixedOptions[k] = vals;
        });
    }
    invRefreshFixed(values);
    alert('选项已应用，保存固定内容后永久生效');
}
window.invApplyOpts = invApplyOpts;

async function invSaveFixed() {
    if (!ready.invoice || pending.has('invoice')) return;
    return withBusy('invoice', async () => {
        const cfg = {
            invoice_type: $('invType').value || '', tax_included: $('invTaxInc').value || '',
            item_name: $('invItem').value || '', tax_code: $('invCode').value || '',
            unit: $('invUnit').value || '', tax_rate: $('invRate').value || '',
            options: fixedOptions,
        };
        try {
            await SaveFixedConfig(cfg);
            alert('固定内容已保存到本地配置');
        } catch (e) {
            alert('保存失败: ' + e);
        }
    });
}
window.invSaveFixed = invSaveFixed;

async function invGenerate() {
    if (!ready.invoice || pending.has('invoice')) return;
    return withBusy('invoice', async () => {
        try {
            invCollect();
            if (!invRows.length) { alert('请先添加发票行'); return; }
            const fixed = {
                invoice_type: $('invType').value, tax_included: $('invTaxInc').value,
                item_name: $('invItem').value.trim(), tax_code: $('invCode').value.trim(),
                unit: $('invUnit').value.trim(), tax_rate: $('invRate').value.trim(),
            };
            const out = await nativeDialog(() => SelectSavePath('开票导入.xlsx'));
            if (!out) return;
            renderResult('invResult', 'busy', '生成中…', '正在校验并填写模板。');
            const r = await GenerateInvoice(invRows, fixed, $('invTpl').value.trim(), out, $('invMerge').checked);
            if (r.errors && r.errors.length) {
                renderResult('invResult', 'err', `校验失败 · ${r.errors.length} 项`, '未写入文件，请查看详情并修正。', r.errors);
                return;
            }
            const warnings = r.warnings || [];
            if (warnings.length) {
                renderResult('invResult', 'warn', '生成成功 · 有提醒', `输出：${r.path}`, warnings);
            } else {
                renderResult('invResult', 'ok', '生成成功', `输出：${r.path}`);
            }
        } catch (e) {
            renderResult('invResult', 'err', '生成失败', String(e));
        }
    });
}
window.invGenerate = invGenerate;

async function invImportDetail() {
    if (!ready.invoice || pending.has('invoice')) return;
    return withBusy('invoice', async () => {
        try {
            const path = await nativeDialog(() => SelectFile());
            if (!path) return;
            renderResult('invResult', 'busy', '导入中…', '正在识别明细表头。');
            const r = await ImportInvoiceDetail(path);
            if (!r || !r.rows || !r.rows.length) {
                renderResult('invResult', 'err', '未解析到数据', '请检查表头：应含 抬头/税号/金额/数量/抬头类型。当前行已保留。');
                return;
            }
            invRows = r.rows.map((x) => ({
                invoice_type: x.invoice_type || $('invType').value, tax_included: $('invTaxInc').value,
                buyer: x.buyer || '', tax_id: (x.tax_id || '').replace(/[^0-9A-Za-z]/g, ''), is_natural: x.is_natural || '',
                qty: x.qty || '', amount: x.amount || '', remark: x.remark || '',
                item_name: '', tax_code: '', unit: '', tax_rate: '',
            }));
            invRender();
            const missing = r.missing || [];
            const imported = r.imported != null ? r.imported : r.rows.length;
            const summary = missing.length
                ? `已替换当前全部行；未识别列：${missing.join('、')}`
                : '已替换当前全部行。';
            renderResult('invResult', missing.length ? 'warn' : 'ok', `已导入 ${imported} 条发票明细`, summary, missing);
        } catch (e) {
            renderResult('invResult', 'err', '导入失败', String(e));
        }
    });
}
window.invImportDetail = invImportDetail;

// ================= 图片转 JPG =================
async function pickImgDir(kind) {
    if (!ready.img || pending.has('img')) return;
    return withBusy('img', async () => {
        try {
            const dir = await nativeDialog(() => SelectDir());
            if (dir) {
                if (kind === 'src') {
                    const srcInput = $('imgSrc');
                    srcInput.value = dir;
                    srcInput.title = dir;
                    if (!$('imgOut').value.trim()) {
                        const suggested = dir.replace(/[\\/]+$/, '') + '_jpg';
                        $('imgOut').value = suggested;
                        $('imgOut').title = suggested;
                    }
                } else {
                    $('imgOut').value = dir;
                    $('imgOut').title = dir;
                }
            }
        } catch (e) {
            alert('选择文件夹失败: ' + e);
        }
    });
}
window.pickImgDir = pickImgDir;

async function runImgConvert() {
    if (!ready.img || pending.has('img')) return;
    return withBusy('img', async () => {
        try {
            const src = $('imgSrc').value.trim();
            if (!src) { alert('请选择源文件夹'); return; }
            const out = $('imgOut').value.trim() || src.replace(/[\\/]+$/, '') + '_jpg';
            const q = parseInt($('imgQ').value) || 92;
            renderResult('imgResult', 'busy', '转换中…', `正在处理目录（JPG 质量 ${q}），无百分比进度。`);
            const r = await RunImgConvert(src, out, q);
            const errors = r.errors || [];
            const failed = r.failed != null ? r.failed : errors.length;
            const kind = failed > 0 || errors.length ? 'warn' : 'ok';
            const lines = errors.slice(0, 10);
            if (errors.length > 10) lines.push(`仅展示前 10 条失败详情，共 ${errors.length} 条。`);
            renderResult(
                'imgResult',
                kind,
                `总数 ${r.total} · 转换 ${r.converted} · 复制 ${r.copied} · 失败 ${r.failed}`,
                `输出：${out}`,
                lines,
            );
        } catch (e) {
            renderResult('imgResult', 'err', '转换失败', String(e));
        }
    });
}
window.runImgConvert = runImgConvert;

// ================= 邮箱发送 =================
let mailCfg = null;
let mailAttachments = [];
let mailConfiguredEmail = '';
let mailDirty = false;

function renderMailState(override) {
    const el = $('mailCfgState');
    if (!el) return;
    let text;
    if (override) {
        text = override;
    } else {
        text = mailConfiguredEmail ? `已配置: ${mailConfiguredEmail}` : '未配置';
        if (mailDirty) text += ' · 表单有未保存编辑';
    }
    el.textContent = text;
    el.title = text;
    el.classList.toggle('accent', Boolean(mailConfiguredEmail) && !override);
}

function markMailDirty() {
    mailDirty = true;
    renderMailState();
}

async function mailInit() {
    try {
        try {
            mailCfg = await LoadEmailConfig();
            if (mailCfg && mailCfg.sender_email) {
                mailConfiguredEmail = mailCfg.sender_email;
                mailDirty = false;
                renderMailState();
                $('mailEmail').value = mailCfg.sender_email || '';
                $('mailCode').value = mailCfg.auth_code || '';
                $('mailName').value = mailCfg.sender_name || 'chibarin';
            } else {
                mailConfiguredEmail = '';
                renderMailState();
            }
        } catch (e) {
            renderMailState('未配置');
            renderResult('mailResult', 'warn', '未读取到邮箱配置', '可重新填写并保存配置后继续使用。');
        }
    } finally {
        ready.email = true;
        syncLocks();
    }
}
window.mailInit = mailInit;

async function mailPreset() {
    if (!ready.email || pending.has('email')) return;
    return withBusy('email', async () => {
        const p = $('mailProvider').value;
        markMailDirty();
        try {
            const r = await EmailPreset(p);
            if (mailCfg) {
                mailCfg.smtp_host = r.host;
                mailCfg.smtp_port = r.port;
            }
        } catch (e) {
            renderResult('mailResult', 'err', '服务商预设读取失败', String(e));
        }
    });
}
window.mailPreset = mailPreset;

async function mailSave() {
    if (!ready.email || pending.has('email')) return;
    return withBusy('email', async () => {
        const email = $('mailEmail').value.trim();
        const code = $('mailCode').value.trim();
        if (!email || !code) { alert('请填写发件邮箱和授权码'); return; }
        const p = $('mailProvider').value;
        let r;
        try {
            r = await EmailPreset(p);
        } catch (e) {
            mailDirty = true;
            renderMailState();
            renderResult('mailResult', 'err', '邮箱配置保存失败', '配置未持久化。', [String(e)]);
            alert('保存失败（未持久化）: ' + e);
            return;
        }
        mailCfg = {
            sender_email: email, auth_code: code,
            smtp_host: r.host, smtp_port: r.port,
            sender_name: $('mailName').value.trim() || 'chibarin',
        };
        try {
            await SaveEmailConfig(mailCfg);
            mailConfiguredEmail = email;
            mailDirty = false;
            renderMailState();
            renderResult('mailResult', 'ok', '邮箱配置已保存', `发件邮箱：${email}`);
            alert('邮箱配置已保存');
        } catch (e) {
            mailDirty = true;
            renderMailState();
            renderResult('mailResult', 'err', '邮箱配置保存失败', '配置未持久化，请核对后重试。', [String(e)]);
            alert('保存失败（未持久化）: ' + e);
        }
    });
}
window.mailSave = mailSave;

async function mailClearCfg() {
    if (!ready.email || pending.has('email')) return;
    return withBusy('email', async () => {
        try {
            await SaveEmailConfig({
                sender_email: '', auth_code: '', smtp_host: '', smtp_port: '', sender_name: '',
            });
            mailCfg = null;
            mailConfiguredEmail = '';
            mailDirty = false;
            $('mailEmail').value = '';
            $('mailCode').value = '';
            renderMailState();
            renderResult('mailResult', 'ok', '邮箱配置已清除', '发送前请重新保存发件配置。');
            alert('已清除邮箱配置');
        } catch (e) {
            renderMailState();
            renderResult('mailResult', 'err', '清除邮箱配置失败', '原配置保持不变。', [String(e)]);
            alert('清除失败: ' + e);
        }
    });
}
window.mailClearCfg = mailClearCfg;

function showAttachmentNames() {
    const input = $('mailAttach');
    if (!input) return;
    input.value = mailAttachments.map((p) => p.split(/[\\/]/).pop()).join('; ');
    input.title = mailAttachments.join('; ');
}

async function mailPickAttach() {
    if (!ready.email || pending.has('email')) return;
    return withBusy('email', async () => {
        try {
            const path = await nativeDialog(() => SelectAttachFile());
            if (path) {
                mailAttachments.push(path);
                showAttachmentNames();
            }
        } catch (e) {
            alert('选择附件失败: ' + e);
        }
    });
}
window.mailPickAttach = mailPickAttach;

function mailClearAttach() {
    if (!ready.email || pending.has('email')) return;
    mailAttachments = [];
    const input = $('mailAttach');
    if (input) {
        input.value = '';
        input.title = '';
    }
}
window.mailClearAttach = mailClearAttach;

async function mailSend() {
    if (!ready.email || pending.has('email')) return;
    return withBusy('email', async () => {
        if (!mailCfg || !mailCfg.sender_email) { alert('请先设置邮箱'); return; }
        const to = $('mailTo').value.trim();
        const subject = $('mailSubject').value.trim();
        const body = $('mailBody').value;
        if (!to) { alert('请填写收件人'); return; }
        renderResult('mailResult', 'busy', '发送中…', '正在提交邮件与附件。');
        try {
            const r = await SendEmail(mailCfg, to, subject, body, mailAttachments);
            if (r && r.ok) {
                renderResult('mailResult', 'ok', r.msg || '邮件已发送', '');
            } else {
                renderResult('mailResult', 'err', (r && r.msg) || '发送失败', '邮件未发送，请核对配置、收件人与附件。');
            }
        } catch (e) {
            renderResult('mailResult', 'err', '发送失败', String(e));
        }
    });
}
window.mailSend = mailSend;

// ================= 外观设置 =================
let themeCfg = { ...LIGHT_THEME };
let themeImagePath = '';
let savedThemeImagePath = '';
let imageAwaitingSave = false;
let bgCacheStamp = Date.now();

function themeNumber(v, fallback, min, max) {
    const n = (v == null || v === '') ? NaN : Number(v);
    return Math.max(min, Math.min(max, Number.isFinite(n) ? n : fallback));
}

function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    let h = m[1];
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance(rgb) {
    const channels = rgb.map((v) => {
        const x = v / 255;
        return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a, b) {
    const hi = Math.max(a, b);
    const lo = Math.min(a, b);
    return (hi + 0.05) / (lo + 0.05);
}

function pickOnAccent(accentHex) {
    const rgb = hexToRgb(accentHex);
    if (!rgb) return '#ffffff';
    const lum = relativeLuminance(rgb);
    const white = contrastRatio(lum, 1);
    const black = contrastRatio(lum, 0);
    return white >= black ? '#ffffff' : '#000000';
}

function themeApplyCSS() {
    const s = document.documentElement.style;
    document.documentElement.dataset.palette = themeCfg.dark_mode ? 'dark' : 'light';
    s.setProperty('--bg', themeCfg.background || LIGHT_THEME.background);
    s.setProperty('--card', themeCfg.card_color || LIGHT_THEME.card_color);
    s.setProperty('--text', themeCfg.text_color || LIGHT_THEME.text_color);
    s.setProperty('--accent', themeCfg.accent_color || LIGHT_THEME.accent_color);
    const cardRgb = hexToRgb(themeCfg.card_color);
    s.setProperty('--card-rgb', cardRgb ? cardRgb.join(',') : '255,255,255');
    s.setProperty('--on-accent', pickOnAccent(themeCfg.accent_color || LIGHT_THEME.accent_color));

    const blur = themeNumber(themeCfg.blur, 10, 0, 20);
    const opacity = themeNumber(themeCfg.opacity, 75, 10, 90);
    s.setProperty('--card-blur', `${blur}px`);
    s.setProperty('--card-alpha', String(opacity / 100));
    $('themeBlur').value = blur;
    $('themeBlurVal').textContent = `${blur}px`;
    $('themeOpacity').value = opacity;
    $('themeOpacityVal').textContent = `${opacity}%`;
    if (themeCfg.background) $('themeBgColor').value = themeCfg.background;

    const showBgPath = imageAwaitingSave
        ? savedThemeImagePath
        : ((themeImagePath && themeImagePath === savedThemeImagePath) ? savedThemeImagePath : '');
    if (showBgPath) {
        document.body.style.background = `url('/api/bg?v=${bgCacheStamp}') center/cover no-repeat fixed`;
        document.body.style.backgroundColor = themeCfg.background || LIGHT_THEME.background;
    } else {
        document.body.style.background = themeCfg.background || LIGHT_THEME.background;
    }

    const demo = $('themeDemo');
    if (demo) {
        const demoRgb = cardRgb || [255, 255, 255];
        demo.style.setProperty('--demo-bg', themeCfg.background || LIGHT_THEME.background);
        demo.style.setProperty('--demo-ink', themeCfg.text_color || LIGHT_THEME.text_color);
        demo.style.setProperty('--demo-accent', themeCfg.accent_color || LIGHT_THEME.accent_color);
        demo.style.setProperty('--demo-paper-rgb', demoRgb.join(','));
        demo.style.setProperty('--demo-alpha', String(opacity / 100));
        demo.style.setProperty('--demo-blur', `${blur}px`);
        const note = demo.querySelector('.theme-demo-note');
        if (note) {
            if (imageAwaitingSave) {
                note.textContent = savedThemeImagePath
                    ? '新图片已下载，保存后加载实际图片；当前仍显示已保存背景。'
                    : '图片已下载，保存后加载实际图片。';
            } else if (showBgPath) {
                note.textContent = '当前显示已保存背景图；预览反映真实颜色、模糊与透明度。';
            } else if (savedThemeImagePath && !themeImagePath) {
                note.textContent = '图片仅本次预览已清除；当前版本无法持久化清图，重启可能恢复已保存图片。';
            } else {
                note.textContent = '当前使用纯色背景预览。';
            }
        }
    }
}

function themePreview() {
    if (pending.has('theme') || !ready.theme) return;
    themeCfg.blur = themeNumber($('themeBlur').value, 10, 0, 20);
    themeCfg.opacity = themeNumber($('themeOpacity').value, 75, 10, 90);
    themeApplyCSS();
    renderResult('themeState', 'warn', '外观预览尚未保存', `模糊 ${themeCfg.blur}px · 卡片透明度 ${themeCfg.opacity}%`);
}
window.themePreview = themePreview;

async function themeApplyImage() {
    if (!ready.theme || pending.has('theme')) return;
    return withBusy('theme', async () => {
        const url = $('themeImgApi').value.trim();
        if (!url) { alert('请输入图片 API 地址'); return; }
        renderResult('themeState', 'busy', '获取图片中…', '正在下载图片到本地缓存。');
        try {
            const path = await DownloadBackgroundImage(url);
            if (!path) {
                renderResult('themeState', 'err', '图片获取失败', '未返回本地路径，保留当前背景。');
                return;
            }
            themeImagePath = path;
            imageAwaitingSave = true;
            themeApplyCSS();
            renderResult('themeState', 'warn', '图片已下载，保存后加载实际图片', '当前不提前显示新图；显式保存并确认路径后刷新本地背景。');
        } catch (e) {
            renderResult('themeState', 'err', '图片获取失败', `保留当前背景：${String(e)}`);
        }
    });
}
window.themeApplyImage = themeApplyImage;

function themeClearImage() {
    if (pending.has('theme') || !ready.theme) return;
    themeImagePath = '';
    imageAwaitingSave = false;
    themeApplyCSS();
    renderResult('themeState', 'warn', '图片已清除（仅本次预览）', '当前版本无法持久化清图，重启可能恢复已保存图片。');
}
window.themeClearImage = themeClearImage;

async function themeInit() {
    let failed = false;
    try {
        try {
            const r = await fetch('/api/theme');
            if (r.ok) {
                const t = await r.json();
                themeCfg = {
                    background: t.background || LIGHT_THEME.background,
                    card_color: t.card_color || LIGHT_THEME.card_color,
                    text_color: t.text_color || LIGHT_THEME.text_color,
                    accent_color: t.accent_color || LIGHT_THEME.accent_color,
                    dark_mode: !!t.dark_mode,
                    blur: t.blur != null ? t.blur : LIGHT_THEME.blur,
                    opacity: t.opacity != null ? t.opacity : LIGHT_THEME.opacity,
                };
            } else {
                failed = true;
            }
        } catch (e) {
            failed = true;
        }
        if (!failed) {
            try {
                const img = await fetch('/api/theme/imagepath');
                if (img.ok) {
                    const p = await img.json();
                    if (p && p.path) {
                        themeImagePath = p.path;
                        savedThemeImagePath = p.path;
                        imageAwaitingSave = false;
                        bgCacheStamp = Date.now();
                    }
                }
            } catch (e) { /* 无图片 */ }
        }
    } finally {
        ready.theme = true;
        themeApplyCSS();
        syncLocks();
        if (failed) {
            renderResult('themeState', 'warn', '主题读取失败', '读取失败，仅本次默认显示，未保存');
        }
    }
}
window.themeInit = themeInit;

function themeApplyCustom() {
    if (pending.has('theme') || !ready.theme) return;
    themeCfg.background = $('themeBgColor').value;
    themeApplyCSS();
    renderResult('themeState', 'warn', '外观预览尚未保存', `已应用纯色背景 ${themeCfg.background}`);
}
window.themeApplyCustom = themeApplyCustom;

async function themeSave() {
    if (!ready.theme || pending.has('theme')) return;
    return withBusy('theme', async () => {
        renderResult('themeState', 'busy', '保存外观设置中…', '正在写入本地配置。');
        try {
            const payload = { ...themeCfg, image_path: themeImagePath };
            const r = await fetch('/api/theme', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            if (!r.ok) {
                renderResult('themeState', 'err', '外观设置保存失败', `服务返回状态 ${r.status}，当前预览保留。`);
                return;
            }
            if (themeImagePath) {
                let confirmed = false;
                try {
                    const img = await fetch('/api/theme/imagepath');
                    if (img.ok) {
                        const p = await img.json();
                        if (p && p.path === themeImagePath) confirmed = true;
                    }
                } catch (e) {
                    confirmed = false;
                }
                if (confirmed) {
                    savedThemeImagePath = themeImagePath;
                    imageAwaitingSave = false;
                    bgCacheStamp = Date.now();
                    themeApplyCSS();
                    renderResult('themeState', 'ok', '外观设置已保存', '颜色与背景图片已保存，下次启动自动恢复。');
                    alert('外观设置已保存（下次启动自动恢复）');
                } else {
                    themeApplyCSS();
                    renderResult('themeState', 'warn', '颜色已保存，图片路径未确认', '主题颜色已持久化，但背景图片路径未能确认；可重新保存。');
                    alert('颜色已保存，图片路径未确认');
                }
            } else {
                themeApplyCSS();
                if (savedThemeImagePath) {
                    renderResult('themeState', 'warn', '外观设置已保存（图片清除未持久化）', '当前版本无法持久化清图，重启可能恢复已保存图片；颜色设置已保存。');
                    alert('颜色设置已保存；当前版本无法持久化清图，重启可能恢复已保存图片');
                } else {
                    renderResult('themeState', 'ok', '外观设置已保存', '颜色、模糊度与卡片透明度已保存，下次启动自动恢复。');
                    alert('外观设置已保存（下次启动自动恢复）');
                }
            }
        } catch (e) {
            renderResult('themeState', 'err', '外观设置保存失败', `未保存：${String(e)}`);
        }
    });
}
window.themeSave = themeSave;

function themeReset() {
    if (pending.has('theme') || !ready.theme) return;
    themeCfg = { ...LIGHT_THEME };
    themeApplyCSS();
    renderResult('themeState', 'warn', '已恢复亮色默认', '尚未保存；图片状态保持，可单独清除');
}
window.themeReset = themeReset;

// ================= 关于与更新 =================
async function updateInit() {
    try {
        try {
            const v = await Version();
            const text = v || '—';
            $('verNow').textContent = text;
            $('footerVersion').textContent = text;
        } catch (e) {
            $('verNow').textContent = '—';
            $('footerVersion').textContent = '—';
        }
        try {
            const c = await GetUpdateConfig();
            const mirror = c && c.mirror ? c.mirror : '';
            $('upMirror').value = mirror;
            $('upMirror').title = mirror;
        } catch (e) {
            $('upCfgState').textContent = '更新配置读取失败';
        }
        if (!updateListenerReady) {
            EventsOn('update:progress', (p) => {
                if (!pending.has('about') || !updateDownloading) return;
                const wrap = $('upBarWrap'), bar = $('upBar'), st = $('upStage'), amount = $('upAmount');
                if (!wrap || !bar || !st || !amount) return;
                wrap.hidden = false;
                if (p && p.total > 0) {
                    bar.hidden = false;
                    const pct = Math.max(0, Math.min(100, Math.round(p.got * 100 / p.total)));
                    bar.value = pct;
                    st.textContent = p.stage || '';
                    amount.textContent = `${pct}% · ${(p.got / 1048576).toFixed(1)} / ${(p.total / 1048576).toFixed(1)} MB`;
                    renderResult('upState', 'busy', '更新下载中…', `${p.stage || '下载中'} ${pct}%（${(p.got / 1048576).toFixed(1)} / ${(p.total / 1048576).toFixed(1)} MB）`);
                } else if (p) {
                    bar.hidden = true;
                    bar.value = 0;
                    st.textContent = p.stage || '';
                    amount.textContent = '总大小未知';
                    renderResult('upState', 'busy', '更新下载中…', `${p.stage || '下载中'} · 总大小未知`);
                }
            });
            updateListenerReady = true;
        }
    } finally {
        ready.about = true;
        syncLocks();
    }
}
window.updateInit = updateInit;

async function updateCheck() {
    if (!ready.about || pending.has('about') || updateHandoff) return;
    return withBusy('about', async () => {
        upInfo = null;
        $('upNotes').hidden = true;
        $('upNotes').textContent = '';
        $('upBarWrap').hidden = true;
        $('upBar').hidden = false;
        $('upBar').value = 0;
        $('upStage').textContent = '';
        $('upAmount').textContent = '';
        syncLocks();
        renderResult('upState', 'busy', '检查更新中…', '正在读取版本信息。');
        try {
            const info = await CheckUpdate();
            upInfo = info || null;
            if (!upInfo || upInfo.error) {
                const msg = upInfo && upInfo.error ? String(upInfo.error) : '未返回更新信息';
                renderResult('upState', 'err', '检查更新失败', msg);
                return;
            }
            if (!upInfo.has_update) {
                renderResult('upState', 'ok', '已是最新版本', `当前版本 ${upInfo.current || '—'}`);
                return;
            }
            const notes = upInfo.notes && String(upInfo.notes).trim() ? String(upInfo.notes) : '未提供更新说明';
            $('upNotes').textContent = notes;
            $('upNotes').hidden = false;
            const latest = upInfo.latest || '—';
            const current = upInfo.current || '—';
            if (validUpdate()) {
                renderResult('upState', 'warn', `发现新版本 ${latest}（当前 ${current}）`, '请阅读更新说明，确认后点击“立即更新”。');
            } else {
                renderResult('upState', 'warn', `发现新版本 ${latest}（当前 ${current}）`, '更新地址无效，暂时无法下载。');
            }
        } catch (e) {
            upInfo = null;
            renderResult('upState', 'err', '检查更新失败', String(e));
        }
    });
}
window.updateCheck = updateCheck;

async function updateRun() {
    if (!ready.about || pending.has('about') || updateHandoff) return;
    if (!validUpdate() && (!upInfo || !upInfo.url || !String(upInfo.url).trim())) {
        await updateCheck();
    }
    if (!validUpdate()) return;
    if (!ready.about || pending.has('about') || updateHandoff) return;
    return withBusy('about', async () => {
        if (!validUpdate()) return;
        if (!confirm(`将下载 ${upInfo.latest} 并自动替换重启，继续？\n更新会退出应用，未保存的发票表格与邮件草稿不会恢复。`)) return;
        updateDownloading = true;
        $('upBarWrap').hidden = true;
        $('upBar').hidden = false;
        $('upBar').value = 0;
        $('upStage').textContent = '';
        $('upAmount').textContent = '';
        renderResult('upState', 'busy', '更新下载中…', '正在准备下载，进度将按真实事件显示。');
        try {
            const r = await StartUpdate(upInfo.url);
            if (r && r.ok) {
                updateHandoff = true;
                renderResult('upState', 'ok', '下载完成，正在替换并重启…', '本窗口会自动关闭；更新器将替换 EXE 并重启。');
            } else {
                $('upBarWrap').hidden = true;
                renderResult('upState', 'err', '更新失败', (r && r.error) ? String(r.error) : '更新失败');
            }
        } catch (e) {
            $('upBarWrap').hidden = true;
            renderResult('upState', 'err', '更新失败', String(e));
        } finally {
            updateDownloading = false;
        }
    });
}
window.updateRun = updateRun;

async function updateSaveCfg() {
    if (!ready.about || pending.has('about') || updateHandoff) return;
    return withBusy('about', async () => {
        try {
            const cur = await GetUpdateConfig();
            if (!cur || typeof cur !== 'object') throw new Error('无法读取更新配置');
            cur.mirror = $('upMirror').value.trim();
            await SaveUpdateConfig(cur);
            const check = await GetUpdateConfig();
            const savedMirror = check && typeof check.mirror === 'string' ? check.mirror : '';
            if (savedMirror !== cur.mirror) {
                $('upCfgState').textContent = '保存后读回不一致，请重试';
                return;
            }
            $('upMirror').title = cur.mirror;
            $('upCfgState').textContent = cur.mirror ? `加速前缀已保存：${cur.mirror}` : '已保存：留空（直连 GitHub）';
        } catch (e) {
            $('upCfgState').textContent = '保存失败：' + String(e);
        }
    });
}
window.updateSaveCfg = updateSaveCfg;

// 输入框标题与状态同步（不改变业务字段）
const invTplInput = $('invTpl');
if (invTplInput) {
    invTplInput.addEventListener('input', () => {
        invTplInput.title = invTplInput.value;
        setTemplateState(invTplInput.value.trim() ? '手动输入' : '未选择');
    });
}
Object.values(FIXED_IDS).forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('change', () => { el.title = el.value; });
});
['mailEmail', 'mailCode', 'mailName'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('input', markMailDirty);
});
const upMirrorInput = $('upMirror');
if (upMirrorInput) {
    upMirrorInput.addEventListener('input', () => { upMirrorInput.title = upMirrorInput.value; });
}

// 页面加载后: 渲染初始空行 + 加载邮箱配置 + 加载固定内容配置 + 加载外观设置 + 版本/更新
document.addEventListener('DOMContentLoaded', () => {
    invRender();
    mailInit();
    invLoadFixed();
    themeInit();
    updateInit();

    renderResult('result', 'idle', '准备核对', '选择源表和目标表并设置回填映射。');
    renderResult('invResult', 'idle', '明细待生成', '可选择模板、录入或粘贴明细后生成。');
    renderResult('imgResult', 'idle', '准备转换', '选择源文件夹后开始转换，未指定输出时使用默认目录。');
    renderResult('mailResult', 'idle', '邮件待发送', '保存发件配置后填写收件人、主题与正文。');
    renderResult('themeState', 'idle', '当前外观', '调整参数可实时预览，显式保存后持久化。');
    renderResult('upState', 'idle', '尚未检查更新', '点击“检查更新”查看版本与更新说明。');
    syncLocks();
});
