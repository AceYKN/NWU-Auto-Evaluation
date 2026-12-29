// ==UserScript==
// @name         西北大学自动评教
// @namespace    http://tampermonkey.net/
// @version      10.7
// @description  只补空白评分和评语，保留已有内容并逐项保存。支持复核后一键提交已评完课程。
// @author       Taffy
// @match        *://jwgl.nwu.edu.cn/jwglxt/*
// @grant        none
// @run-at       document-end
// @allFrames    true
// @homepageURL  https://github.com/AceYKN/NWU-Auto-Evaluation
// @supportURL   https://github.com/AceYKN/NWU-Auto-Evaluation/issues
// @license      MIT
// @downloadURL  https://update.greasyfork.org/scripts/562622/%E8%A5%BF%E5%8C%97%E5%A4%A7%E5%AD%A6%E8%87%AA%E5%8A%A8%E8%AF%84%E6%95%99.user.js
// @updateURL    https://update.greasyfork.org/scripts/562622/%E8%A5%BF%E5%8C%97%E5%A4%A7%E5%AD%A6%E8%87%AA%E5%8A%A8%E8%AF%84%E6%95%99.meta.js
// ==/UserScript==

(function () {
    'use strict';

    // 只让顶层页面运行一份，避免 @allFrames 在多个同源 frame 中重复操作。
    if (window.top !== window.self) return;

    const CONFIG = {
        interval: 3500,
        loadTimeout: 15000,
        actionTimeout: 20000,
        comments: [
            '老师教学认真，重点突出，课堂氛围好。',
            '课程内容充实，老师讲解细致，收获很大。',
            '教学方式灵活，能够调动学生积极性。',
            '老师治学严谨，对学生负责。'
        ]
    };

    const UI_ID = 'nwu-auto-panel-v100';
    let running = false;

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const normalize = (value) => String(value || '').replace(/\s+/g, '').trim();
    const randomComment = () => CONFIG.comments[Math.floor(Math.random() * CONFIG.comments.length)];

    function getSameOriginWindows(root = window.top, result = [], seen = new Set()) {
        if (seen.has(root)) return result;
        seen.add(root);
        result.push(root);
        try {
            for (let i = 0; i < root.frames.length; i++) {
                // 读取 location.href 会触发跨域检查。
                void root.frames[i].location.href;
                getSameOriginWindows(root.frames[i], result, seen);
            }
        } catch (_) {
            // 忽略跨域 frame。
        }
        return result;
    }

    function findEvaluationContext() {
        for (const win of getSameOriginWindows()) {
            try {
                const doc = win.document;
                const $ = win.jQuery;
                if ($ && doc.querySelector('#tempGrid')) return { win, doc, $ };
            } catch (_) {
                // frame 可能在遍历期间导航。
            }
        }
        return null;
    }

    async function waitFor(predicate, timeout = CONFIG.loadTimeout, interval = 100) {
        const deadline = Date.now() + timeout;
        let lastError;
        while (Date.now() < deadline) {
            try {
                const value = predicate();
                if (value) return value;
            } catch (error) {
                lastError = error;
            }
            await sleep(interval);
        }
        if (lastError) console.warn('[NWU Auto]', lastError);
        return null;
    }

    function setStatus(text, isError = false) {
        const status = document.getElementById('nwu-auto-status-v100');
        if (!status) return;
        status.style.display = 'block';
        status.style.color = isError ? '#d63031' : '#0984e3';
        status.textContent = text;
    }

    function setButtonsDisabled(disabled) {
        const panel = document.getElementById(UI_ID);
        if (!panel) return;
        panel.querySelectorAll('#nwu-auto-actions button').forEach((button) => {
            button.disabled = disabled;
            button.style.opacity = disabled ? '0.65' : '1';
            button.style.cursor = disabled ? 'not-allowed' : 'pointer';
        });
    }

    function isBlank(element) {
        return element.value.trim() === '' && !element.validity?.badInput;
    }

    async function nativeInsert(element, value) {
        if (!isBlank(element)) return;
        if (element.disabled || element.readOnly) throw new Error('空白项不可编辑，请手动检查');
        const doc = element.ownerDocument;
        const win = doc.defaultView;

        element.focus();
        element.click();
        await sleep(40);
        if (!element.isConnected || doc.activeElement !== element ||
            element.disabled || element.readOnly || !isBlank(element)) {
            throw new Error('输入框已变化，已停止填写');
        }

        if (typeof element.select === 'function') {
            element.select();
        } else {
            const range = doc.createRange();
            range.selectNodeContents(element);
            const selection = win.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        }

        if (!isBlank(element) || doc.activeElement !== element) throw new Error('输入内容已变化');
        try {
            doc.execCommand('insertText', false, value);
        } catch (_) {}

        // execCommand 可能返回 true 却未改变 value，因此同时核对最终值。
        if (isBlank(element)) {
            let proto = Object.getPrototypeOf(element);
            let descriptor;
            while (proto && !descriptor) {
                descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
                proto = Object.getPrototypeOf(proto);
            }
            if (descriptor && descriptor.set) descriptor.set.call(element, value);
            else element.value = value;
            element.dispatchEvent(new win.Event('input', { bubbles: true }));
        }

        element.dispatchEvent(new win.Event('change', { bubbles: true }));
        element.dispatchEvent(new win.Event('blur', { bubbles: true }));
    }

    function simulateMouseClick(element) {
        if (!element || element.disabled) return false;
        const win = element.ownerDocument.defaultView;
        element.scrollIntoView({ block: 'center', inline: 'nearest' });
        const rect = element.getBoundingClientRect();
        const options = {
            bubbles: true,
            cancelable: true,
            view: win,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2
        };
        ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click'].forEach((type) => {
            element.dispatchEvent(new win.MouseEvent(type, options));
        });
        return true;
    }

    function getGrid(ctx) {
        return ctx.$('#tempGrid');
    }

    function getRows(ctx) {
        return Array.from(ctx.doc.querySelectorAll('#tempGrid tr.jqgrow'));
    }

    // 教务系统会重写 Array.prototype.filter，回调参数顺序与原生实现不同。
    // 此处显式循环，避免页面脚本污染内建方法后把数组索引误当成 DOM 元素。
    function filterRows(ctx, predicate) {
        const result = [];
        for (const row of getRows(ctx)) {
            if (predicate(row)) result.push(row);
        }
        return result;
    }

    function findRowById(ctx, rowId) {
        for (const row of getRows(ctx)) {
            if (row.id === rowId) return row;
        }
        return null;
    }

    function isVisible(element) {
        if (!element || !element.isConnected) return false;
        const win = element.ownerDocument.defaultView;
        const style = win.getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden' &&
            Number(style.opacity || 1) !== 0 && element.getClientRects().length > 0;
    }

    function getCellText(row, column) {
        const cell = row.querySelector(`[aria-describedby="tempGrid_${column}"]`);
        return normalize(cell && cell.textContent);
    }

    function getRowStatus(row) {
        return getCellText(row, 'tjztmc');
    }

    function getRowLabel(row) {
        const teacher = getCellText(row, 'jzgmc');
        const course = getCellText(row, 'kcmc');
        return `${course || '未知课程'} / ${teacher || '未知教师'}`;
    }

    function isSubmitted(row) {
        const code = getCellText(row, 'tjzt');
        const status = getRowStatus(row);
        return code === '1' || status === '提交' || status.includes('已提交');
    }

    function isEvaluationComplete(row) {
        return getRowStatus(row).includes('已评完');
    }

    async function waitForGridIdle(ctx, expectedRows = 0) {
        await sleep(250);
        return waitFor(() => {
            const loading = ctx.doc.querySelector('#load_tempGrid');
            const loadingVisible = isVisible(loading);
            const rows = getRows(ctx).length;
            return !loadingVisible && rows >= expectedRows;
        }, CONFIG.loadTimeout);
    }

    const initializedGrids = new WeakSet();
    const loadedLists = new WeakMap();

    function pageState(ctx) {
        const grid = getGrid(ctx);
        const read = name => Number(grid.jqGrid('getGridParam', name));
        return { total: read('records'), page: read('page'), pages: read('lastpage'),
            size: read('rowNum'), rows: getRows(ctx).length };
    }

    function idle(ctx) {
        return !ctx.doc.querySelector('#loading_status') &&
            !isVisible(ctx.doc.querySelector('#load_tempGrid'));
    }

    function fullPage(ctx, total) {
        const p = pageState(ctx);
        return idle(ctx) && p.total === total && p.rows === total &&
            p.pages === 1 && p.page === 1 && p.size >= total;
    }

    // 表单中的教师编号与列表不一定相同。用教学班、课程、学时和教师姓名联合核对。
    function courseKey(row) {
        const parts = [];
        for (const field of ['jxb_id', 'kch_id', 'xsdm', 'jzgmc']) {
            const value = getCellText(row, field);
            if (!value) throw new Error('课程缺少识别字段：' + field);
            parts.push(value);
        }
        return JSON.stringify(parts);
    }

    async function expandGridToAllRows(ctx, automatic = false) {
        const table = ctx.doc.querySelector('#tempGrid');
        initializedGrids.add(table);
        const initial = await waitFor(() => {
            const p = pageState(ctx);
            return idle(ctx) && Number.isSafeInteger(p.total) && p.total > 0 &&
                p.rows > 0 && p.pages > 0 && p.page > 0 && p;
        });
        if (!initial) throw new Error('课程列表或右侧表单尚未加载完成');
        const total = initial.total;
        if (!fullPage(ctx, total)) {
            if (visibleModal(ctx)) throw new Error('请先处理页面弹窗');
            const select = ctx.doc.querySelector('#gbox_tempGrid .ui-pg-selbox');
            if (!select || select.disabled) throw new Error('课程分页控件不可用，请手动展开');
            let size = Infinity;
            for (const option of select.options) {
                const n = Number(option.value);
                if (!option.disabled && Number.isSafeInteger(n) && n >= total && n < size) size = n;
            }
            if (!Number.isFinite(size)) throw new Error('每页人数上限不足，未处理部分列表');
            if (automatic && (initial.page !== 1 || ctx.doc.querySelector('#ajaxForm1 :focus') ||
                automatic.touched || !table.isConnected)) return;
            setStatus('正在展开全部 ' + total + ' 项…');
            select.value = String(size);
            getGrid(ctx).jqGrid('setGridParam', { page: 1, rowNum: size }).trigger('reloadGrid');
            if (!await waitFor(() => fullPage(ctx, total))) {
                throw new Error('列表未完整加载或首行表单仍在加载，当前 ' + getRows(ctx).length + '/' + total + ' 项');
            }
            setStatus('已展开全部 ' + total + ' 项');
        }
        if (automatic) return total;
        const ids = new Map(), keys = new Set();
        for (const row of getRows(ctx)) {
            const key = courseKey(row);
            if (!row.id || ids.has(row.id) || keys.has(key)) throw new Error('无法唯一区分课程和教师，请人工核对');
            ids.set(row.id, key);
            keys.add(key);
        }
        loadedLists.set(ctx.doc, ids);
        return total;
    }

    // 只在首次进入学生评价时展开一次，用户开始操作后不再自动刷新。
    async function preparePages() {
        if (running) return;
        const ctx = findEvaluationContext();
        if (!ctx || !ctx.doc.querySelector('#kctitle') || !ctx.doc.querySelector('#panel_content')) return;
        const table = ctx.doc.querySelector('#tempGrid');
        if (!table || initializedGrids.has(table)) return;
        initializedGrids.add(table);
        const state = { touched: false };
        const mark = e => {
            if (e.target.closest?.('#gbox_tempGrid,#ajaxForm1')) state.touched = true;
        };
        const events = ['pointerdown','input','keydown','change'];
        for (const event of events) ctx.doc.addEventListener(event, mark, true);
        let locked = false;
        try {
            const ready = await waitFor(() => {
                if (running || state.touched || !table.isConnected) return 'cancel';
                const p = pageState(ctx);
                return p.rows > 0 && p.total > p.rows && p.pages > 1 && idle(ctx) ? 'expand' :
                    (p.total > 0 && fullPage(ctx, p.total) ? 'done' : false);
            });
            if (ready !== 'expand') return;
            await sleep(400);
            if (running || state.touched || !table.isConnected || !idle(ctx) || visibleModal(ctx)) return;
            locked = running = true;
            setButtonsDisabled(true);
            await expandGridToAllRows(ctx, state);
        } catch (error) {
            if (locked) setStatus('❌ ' + error.message, true);
        } finally {
            for (const event of events) ctx.doc.removeEventListener(event, mark, true);
            if (locked) {
                running = false;
                setButtonsDisabled(false);
            }
        }
    }

    async function selectRowAndWait(ctx, row) {
        const doc = ctx.doc;
        const ids = loadedLists.get(doc);
        const expected = ids?.get(row.id);
        if (!expected || courseKey(row) !== expected) throw new Error('课程顺序发生变化，请重新核对列表');
        const label = getRowLabel(row);
        const deadline = Date.now() + CONFIG.loadTimeout;
        const current = () => {
            const fresh = findRowById(ctx, row.id);
            if (!fresh || courseKey(fresh) !== expected) throw new Error('目标课程已变化：' + label);
            return fresh;
        };
        const matches = () => {
            if (!fullPage(ctx, ids.size) || current().getAttribute('aria-selected') !== 'true') return false;
            const body = ctx.$('div.xspj-body');
            const form = doc.querySelector('#ajaxForm1');
            if (body.length !== 1 || !form || !form.querySelector('input.input-pjf')) return false;
            const button = form.querySelector(isEvaluationComplete(row) ? '#btn_xspj_tj' : '#btn_xspj_bc');
            if (!button || button.disabled || !isVisible(button)) return false;
            const fields = [];
            for (const field of ['jxb_id','kch_id','xsdm']) fields.push(normalize(String(body.data(field) ?? '')));
            fields.push(normalize(doc.querySelector('#jsxm')?.textContent));
            return JSON.stringify(fields) === expected;
        };
        let attempts = 0, nextTry = 0;
        while (Date.now() < deadline) {
            if (visibleModal(ctx)) throw new Error('切换课程时出现弹窗，请检查页面');
            if (fullPage(ctx, ids.size)) {
                if (matches()) {
                    const form = doc.querySelector('#ajaxForm1');
                    await sleep(300);
                    if (!visibleModal(ctx) && form === doc.querySelector('#ajaxForm1') && matches()) return true;
                    continue;
                }
                if (Date.now() >= nextTry) {
                    if (attempts >= 3) break;
                    const fresh = current();
                    if (attempts && fresh.getAttribute('aria-selected') !== 'true') {
                        throw new Error('选中课程已改变，已停止：' + label);
                    }
                    // 与站点 loadComplete 使用同一个选行入口。加载期间不再次选行。
                    getGrid(ctx).setSelection(fresh.id);
                    attempts++;
                    nextTry = Date.now() + 2000;
                }
            }
            await sleep(120);
        }
        throw new Error('课程切换未确认：' + label + '，右侧教师：' +
            (doc.querySelector('#jsxm')?.textContent || '未加载'));
    }

    function visibleModal(ctx) {
        const modals = Array.from(ctx.doc.querySelectorAll('.bootbox.modal, .modal'));
        for (let i = modals.length - 1; i >= 0; i--) {
            if (isVisible(modals[i])) return modals[i];
        }
        return null;
    }

    function modalConfirmButton(modal) {
        const selectors = [
            "button[data-bb-handler='confirm']",
            "button[data-bb-handler='ok']",
            '.modal-footer .btn-primary',
            '#btn_ok'
        ];
        for (const selector of selectors) {
            const button = modal.querySelector(selector);
            if (button && !button.disabled && isVisible(button)) return button;
        }
        return null;
    }

    async function finishAction(ctx, rowId, successStatus, actionName) {
        const deadline = Date.now() + CONFIG.actionTimeout;
        let successSeen = false;

        while (Date.now() < deadline) {
            const modal = visibleModal(ctx);
            if (modal) {
                const text = normalize(modal.textContent);
                const button = modalConfirmButton(modal);
                const isSuccess = text.includes(`${actionName}成功`) || text.includes('操作成功');
                const isConfirm = !!modal.querySelector("[data-bb-handler='confirm']") ||
                    /确定.*提交|确认.*提交|确定要提交/.test(text);

                if (isSuccess) {
                    successSeen = true;
                    if (button) simulateMouseClick(button);
                } else if (isConfirm && button) {
                    simulateMouseClick(button);
                } else {
                    if (button) simulateMouseClick(button);
                    throw new Error(text || `${actionName}失败：出现未知提示`);
                }
                await sleep(500);
            }

            const row = findRowById(ctx, rowId);
            if (row && successStatus(row)) return true;
            if (successSeen && !visibleModal(ctx)) {
                await waitForGridIdle(ctx);
            }
            await sleep(150);
        }
        throw new Error(`${actionName}超时，未检测到列表状态更新`);
    }

    async function saveCurrentCourse(ctx, row) {
        const saveButton = ctx.doc.getElementById('btn_xspj_bc');
        if (!saveButton) throw new Error('找不到页面“保存”按钮');
        ctx.$(saveButton).data('enter', '1');
        simulateMouseClick(saveButton);
        await finishAction(ctx, row.id, isEvaluationComplete, '保存');
    }

    async function submitCurrentCourse(ctx, row) {
        const submitButton = ctx.doc.getElementById('btn_xspj_tj');
        if (!submitButton) throw new Error('找不到页面“提交”按钮');
        ctx.$(submitButton).data('enter', '1');
        simulateMouseClick(submitButton);
        await finishAction(ctx, row.id, isSubmitted, '提交');
    }

    async function processCourse(ctx, row, index, total) {
        setStatus(`评价中 ${index + 1}/${total}：${getRowLabel(row)}`);
        if (!await selectRowAndWait(ctx, row)) throw new Error(`课程内容加载超时：${getRowLabel(row)}`);

        const form = ctx.doc.querySelector('#ajaxForm1');
        const scores = form.querySelectorAll('input.input-pjf');
        const comment = form.querySelector("textarea[name='py']");
        // 先记录全部原值，避免联动事件清空后续输入框后被误认为空白。
        const original = new Map();
        for (const field of scores) original.set(field, field.value);
        if (comment) original.set(comment, comment.value);
        const verify = () => {
            const current = findRowById(ctx, row.id);
            if (!form.isConnected || form !== ctx.doc.querySelector('#ajaxForm1') ||
                !current || current.getAttribute('aria-selected') !== 'true' ||
                courseKey(current) !== courseKey(row) || !idle(ctx) || visibleModal(ctx)) {
                throw new Error('课程或表单已变化，已停止保存');
            }
            for (const [field, before] of original) {
                if (!form.contains(field) || field.validity?.badInput ||
                    (before.trim() !== '' && field.value !== before)) {
                    throw new Error('原有评分或评语发生变化，已停止保存，请核对草稿');
                }
            }
        };
        for (const input of scores) {
            verify();
            if (!isBlank(input)) continue;
            await nativeInsert(input, '100');
            await sleep(40);
        }

        verify();
        if (comment && isBlank(comment)) await nativeInsert(comment, randomComment());
        await sleep(500);
        verify();
        for (const field of original.keys()) {
            if (isBlank(field)) throw new Error('仍有空白项，请手动核对后保存');
        }
        await saveCurrentCourse(ctx, row);
    }

    async function runExclusive(task) {
        if (running) return;
        running = true;
        setButtonsDisabled(true);
        try {
            await task();
        } catch (error) {
            console.error('[NWU Auto]', error);
            setStatus(`❌ ${error.message || error}`, true);
            alert(`操作已停止：\n${error.message || error}\n\n请检查当前课程后再重试。`);
        } finally {
            running = false;
            setButtonsDisabled(false);
        }
    }

    async function startAutomation() {
        await runExclusive(async () => {
            const ctx = findEvaluationContext();
            if (!ctx) {
                alert('未检测到课程列表。请先进入【教学评价】→【学生评价】页面。');
                return;
            }

            if (!confirm(
                '准备自动评价所有“未评完”课程？\n\n' +
                '只给空白评分填 100 分、空白评语填随机评语。已有内容保持原样，逐项保存，不提交。\n' +
                '切换课程前请先手动保存当前修改，运行期间请勿操作表单。'
            )) return;

            const records = await expandGridToAllRows(ctx);
            const targets = filterRows(ctx, (row) => !isSubmitted(row) && !isEvaluationComplete(row));
            if (!targets.length) {
                setStatus(`✅ ${records} 项均已保存或提交`);
                alert('没有需要自动评价的课程。');
                return;
            }

            for (let index = 0; index < targets.length; index++) {
                const freshRow = findRowById(ctx, targets[index].id);
                if (!freshRow || isSubmitted(freshRow) || isEvaluationComplete(freshRow)) continue;
                await processCourse(ctx, freshRow, index, targets.length);
                await sleep(CONFIG.interval);
            }

            setStatus(`✅ 已保存 ${targets.length} 项`);
            alert('全部待评价课程已处理并保存。请人工复核后，再使用“一键提交”。');
        });
    }

    async function submitAll() {
        await runExclusive(async () => {
            const ctx = findEvaluationContext();
            if (!ctx) {
                alert('未检测到课程列表。请先进入【教学评价】→【学生评价】页面。');
                return;
            }

            await expandGridToAllRows(ctx);
            const pending = filterRows(ctx, (row) => isEvaluationComplete(row) && !isSubmitted(row));
            const unfinished = filterRows(ctx, (row) => !isEvaluationComplete(row) && !isSubmitted(row));

            if (unfinished.length) {
                alert(`仍有 ${unfinished.length} 项未评完，已取消提交。请先补全并保存。`);
                return;
            }
            if (!pending.length) {
                setStatus('✅ 没有待提交项目');
                alert('没有“已评完”且待提交的课程。');
                return;
            }

            if (!confirm(
                `检测到 ${pending.length} 项已评完、待提交。\n\n` +
                '提交后不可修改或撤回。请确认你已经逐项检查分数和评语。\n\n' +
                '点击【确定】后将依次提交全部项目。'
            )) return;

            let completed = 0;
            for (const target of pending) {
                let row = findRowById(ctx, target.id);
                if (!row || isSubmitted(row)) continue;
                if (!isEvaluationComplete(row)) throw new Error(`状态异常：${getRowLabel(row)} 不再是“已评完”`);

                setStatus(`提交中 ${completed + 1}/${pending.length}：${getRowLabel(row)}`);
                if (!await selectRowAndWait(ctx, row)) throw new Error(`课程内容加载超时：${getRowLabel(row)}`);

                // 行选择完成后再次获取，避免 jqGrid 刷新造成旧 DOM 引用。
                row = findRowById(ctx, target.id);
                await submitCurrentCourse(ctx, row);
                completed++;
                await sleep(CONFIG.interval);
            }

            const remaining = filterRows(ctx, (row) => isEvaluationComplete(row) && !isSubmitted(row));
            if (remaining.length) throw new Error(`仍有 ${remaining.length} 项未提交，请检查页面提示`);

            setStatus(`✅ 已提交 ${completed} 项`);
            alert(`全部完成：本次成功提交 ${completed} 项。`);
        });
    }

    const collapseKey = 'nwu-auto-panel-collapsed';
    let collapsed = false;
    try { collapsed = localStorage.getItem(collapseKey) === '1'; } catch (_) {}

    function injectUI() {
        if (!document.body || document.getElementById(UI_ID)) return;

        const panel = document.createElement('div');
        panel.id = UI_ID;
        panel.style.cssText = [
            'position:fixed',
            'top:120px',
            'right:20px',
            'z-index:2147483647',
            'display:flex',
            'flex-direction:column',
            'align-items:stretch',
            'gap:8px',
            'font-family:system-ui,-apple-system,"Segoe UI",sans-serif'
        ].join(';');

        panel.innerHTML = `
            <button id="nwu-auto-start-v100" style="background:linear-gradient(135deg,#0984e3,#74b9ff);color:#fff;border:0;padding:10px 18px;border-radius:24px;font-weight:700;cursor:pointer;box-shadow:0 4px 15px rgba(0,0,0,.25)">🚀 自动评价并保存</button>
            <button id="nwu-auto-submit-v100" style="background:linear-gradient(135deg,#d63031,#ff7675);color:#fff;border:0;padding:10px 18px;border-radius:24px;font-weight:700;cursor:pointer;box-shadow:0 4px 15px rgba(0,0,0,.25)">✅ 一键提交</button>
            <span id="nwu-auto-status-v100" style="display:none;max-width:260px;background:rgba(255,255,255,.96);padding:5px 8px;border-radius:6px;font-size:12px;font-weight:700;box-shadow:0 2px 8px rgba(0,0,0,.16)"></span>
        `;

        const actions = document.createElement('div');
        actions.id = 'nwu-auto-actions';
        actions.style.cssText = 'display:flex;flex-direction:column;gap:8px';
        while (panel.firstChild) actions.appendChild(panel.firstChild);
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.setAttribute('aria-controls', actions.id);
        toggle.style.cssText = 'align-self:flex-end;background:#334155;color:white;border:0;font:500 13px/20px system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 6px #0002';
        function render() {
            actions.style.display = collapsed ? 'none' : 'flex';
            panel.style.right = collapsed ? '0' : '20px';
            toggle.textContent = collapsed ? '评教' : '收起 ›';
            toggle.style.writingMode = collapsed ? 'vertical-rl' : 'horizontal-tb';
            toggle.style.padding = collapsed ? '10px 3px' : '3px 10px';
            toggle.style.borderRadius = collapsed ? '8px 0 0 8px' : '14px';
            toggle.title = collapsed ? '展开评教面板' : '收起评教面板，不会暂停正在运行的任务';
            toggle.setAttribute('aria-label', toggle.title);
            toggle.setAttribute('aria-expanded', String(!collapsed));
        }
        toggle.addEventListener('click', () => {
            collapsed = !collapsed;
            render();
            try { localStorage.setItem(collapseKey, collapsed ? '1' : '0'); } catch (_) {}
        });
        panel.append(toggle, actions);
        render();
        document.body.appendChild(panel);
        setButtonsDisabled(running);
        document.getElementById('nwu-auto-start-v100').addEventListener('click', startAutomation);
        document.getElementById('nwu-auto-submit-v100').addEventListener('click', submitAll);
    }

    injectUI();
    preparePages();
    setInterval(() => { injectUI(); preparePages(); }, 1000);
})();
