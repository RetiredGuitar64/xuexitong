// ==UserScript==
// @name         超星 MOOC 自动答题助手
// @namespace    http://tampermonkey.net/
// @version      1.0.0
// @description  使用 DeepSeek API 自动回答超星 MOOC 题目
// @author       RetiredGuitar64
// @license      MIT
// @match        https://mooc1.chaoxing.com/mycourse/studentstudy*
// @connect      api.deepseek.com
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @run-at       document-end
// @noframes
// ==/UserScript==

(async function() {
  'use strict';

  // ==================== 常量定义 ====================

  const QUESTION_TYPE_MAP = {
    0: '单选题',
    1: '多选题',
    2: '填空题',
    3: '判断题',
    4: '简答题',
    5: '名词解释',
    6: '论述题',
    9: '分录题',
    11: '连线题',
    14: '完型填空',
    15: '阅读理解',
    16: '综合题',
    17: '程序题',
  };

  const QuestionType = Object.freeze({
    SINGLE_CHOICE: 0,
    MULTI_CHOICE: 1,
    FILL_BLANK: 2,
    TRUE_FALSE: 3,
    SHORT_ANSWER: 4,
    READING_COMP: 15,
  });

  const DEEPSEEK_API_URL = 'https://api.deepseek.com/chat/completions';

  // ==================== 日志面板 ====================

  let logEl, apiInput, questionGrid;
  let appState = {
    running: false,
    questions: [],
    answeredSet: new Set(),
    totalCount: 0,
  };

  function log(level, ...args) {
    const msg = args.join(' ');
    const prefix = '[超星助手] ';
    console[level](prefix + msg);
    if (logEl) {
      const line = document.createElement('div');
      line.className = `cx-log-line cx-log-${level}`;
      line.style.cssText =
        'font-family:monospace;font-size:12px;line-height:1.5;' +
        'padding:1px 0;word-break:break-all;' +
        (level === 'error' ? 'color:#f38ba8;' :
         level === 'warn'  ? 'color:#fab387;' :
         level === 'log'   ? 'color:#a6e3a1;' :
                             'color:#cdd6f4;');
      line.textContent = prefix + msg;
      logEl.appendChild(line);
      logEl.scrollTop = logEl.scrollHeight;
    }
  }

  const logger = {
    log: (...a) => log('log', ...a),
    warn: (...a) => log('warn', ...a),
    error: (...a) => log('error', ...a),
  };

  // ==================== UI 面板 ====================

  async function createPanel() {
    const panel = document.createElement('div');
    panel.id = 'cx-auto-panel';
    panel.style.cssText =
      'position:fixed;top:60px;right:16px;z-index:100000;' +
      'width:360px;max-height:500px;' +
      'background:#1e1e2e;color:#cdd6f4;' +
      'border-radius:8px;font-size:13px;' +
      'box-shadow:0 4px 24px rgba(0,0,0,0.4);' +
      'display:flex;flex-direction:column;overflow:hidden;';

    // 标题栏
    const titleBar = document.createElement('div');
    titleBar.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;' +
      'padding:8px 12px;background:#313244;cursor:move;user-select:none;' +
      'border-radius:8px 8px 0 0;flex-shrink:0;';
    titleBar.innerHTML = '<span style="font-weight:bold;">超星助手 控制台</span>';

    // 选项卡导航
    const tabNav = document.createElement('div');
    tabNav.style.cssText =
      'display:flex;border-bottom:1px solid #45475a;flex-shrink:0;';

    function makeTab(label, active) {
      const t = document.createElement('div');
      t.textContent = label;
      t.style.cssText =
        'flex:1;text-align:center;padding:8px 0;cursor:pointer;user-select:none;font-size:13px;';
      if (active) {
        t.style.color = '#89b4fa';
        t.style.borderBottom = '2px solid #89b4fa';
      } else {
        t.style.color = '#a6adc8';
      }
      return t;
    }

    const questionTab = makeTab('答题卡', true);
    const logTab = makeTab('日志', false);
    const settingsTab = makeTab('设置', false);
    tabNav.appendChild(questionTab);
    tabNav.appendChild(logTab);
    tabNav.appendChild(settingsTab);

    // ---- 答题卡页面 ----
    const questionPage = document.createElement('div');
    questionPage.style.cssText = 'padding:12px;flex:1;overflow-y:auto;';

    // 状态信息行
    const statusRow = document.createElement('div');
    statusRow.id = 'cx-status-row';
    statusRow.style.cssText =
      'display:flex;justify-content:space-between;margin-bottom:10px;font-size:12px;color:#a6adc8;';
    statusRow.innerHTML = '<span>已答: <b id="cx-answered-count" style="color:#a6e3a1;">0</b></span>' +
      '<span>共: <b id="cx-total-count" style="color:#89b4fa;">0</b></span>';
    questionPage.appendChild(statusRow);

    // 操作按钮
    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:8px;margin-bottom:10px;';
    const startBtn = document.createElement('button');
    startBtn.textContent = '启动答题';
    startBtn.style.cssText =
      'flex:1;padding:6px 0;border:none;border-radius:4px;' +
      'background:#2563eb;color:#fff;font-size:14px;font-weight:bold;cursor:pointer;';
    const detectBtn = document.createElement('button');
    detectBtn.textContent = '检测题目';
    detectBtn.style.cssText =
      'flex:1;padding:6px 0;border:none;border-radius:4px;' +
      'background:#45475a;color:#cdd6f4;font-size:14px;cursor:pointer;';
    btnRow.appendChild(startBtn);
    btnRow.appendChild(detectBtn);
    questionPage.appendChild(btnRow);

    // 答题卡网格
    questionGrid = document.createElement('div');
    questionGrid.style.cssText =
      'display:grid;grid-template-columns:repeat(5,1fr);gap:10px;';
    questionPage.appendChild(questionGrid);

    // ---- 日志页面 ----
    const logPage = document.createElement('div');
    logPage.style.cssText = 'display:none;flex-direction:column;flex:1;min-height:0;';

    const logBtnRow = document.createElement('div');
    logBtnRow.style.cssText = 'padding:8px 12px;flex-shrink:0;';
    const clearLogBtn = document.createElement('button');
    clearLogBtn.textContent = '清空日志';
    clearLogBtn.style.cssText =
      'width:100%;padding:6px 0;border:none;border-radius:4px;' +
      'background:#45475a;color:#cdd6f4;font-size:14px;cursor:pointer;';
    clearLogBtn.addEventListener('click', () => { if (logEl) logEl.innerHTML = ''; });
    logBtnRow.appendChild(clearLogBtn);

    logEl = document.createElement('div');
    logEl.style.cssText =
      'flex:1;overflow-y:auto;padding:8px 12px;' +
      'font-family:monospace;font-size:12px;line-height:1.5;' +
      'min-height:120px;max-height:340px;';
    logPage.appendChild(logBtnRow);
    logPage.appendChild(logEl);

    // ---- 设置页面 ----
    const settingsPage = document.createElement('div');
    settingsPage.style.cssText = 'display:none;padding:12px;flex:1;';

    const apiLabel = document.createElement('div');
    apiLabel.textContent = 'DeepSeek API Key';
    apiLabel.style.cssText = 'color:#a6adc8;font-size:12px;margin-bottom:4px;';

    apiInput = document.createElement('input');
    apiInput.type = 'password';
    apiInput.placeholder = 'sk-...';
    apiInput.value = await GM_getValue('cx_deepseek_api_key', '');
    apiInput.style.cssText =
      'width:100%;padding:6px 8px;border:1px solid #45475a;border-radius:4px;' +
      'background:#313244;color:#cdd6f4;font-size:13px;outline:none;' +
      'box-sizing:border-box;';
    apiInput.addEventListener('input', () => {
      GM_setValue('cx_deepseek_api_key', apiInput.value);
    });

    // 自动答题开关
    const autoRow = document.createElement('div');
    autoRow.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;margin-top:12px;';

    const autoLabel = document.createElement('span');
    autoLabel.textContent = '自动答题';
    autoLabel.style.cssText = 'color:#a6adc8;font-size:12px;';

    const autoToggle = document.createElement('label');
    autoToggle.style.cssText =
      'position:relative;display:inline-block;width:40px;height:22px;flex-shrink:0;';

    const autoCheckbox = document.createElement('input');
    autoCheckbox.type = 'checkbox';
    autoCheckbox.checked = await GM_getValue('cx_auto_answer', false);
    autoCheckbox.style.cssText = 'opacity:0;width:0;height:0;';

    const slider = document.createElement('span');
    slider.style.cssText =
      'position:absolute;cursor:pointer;top:0;left:0;right:0;bottom:0;' +
      'background:#45475a;border-radius:22px;transition:0.2s;';
    const sliderDot = document.createElement('span');
    sliderDot.style.cssText =
      'position:absolute;height:18px;width:18px;left:2px;bottom:2px;' +
      'background:#cdd6f4;border-radius:50%;transition:0.2s;';
    slider.appendChild(sliderDot);

    autoCheckbox.addEventListener('change', () => {
      GM_setValue('cx_auto_answer', autoCheckbox.checked);
      slider.style.background = autoCheckbox.checked ? '#2563eb' : '#45475a';
      sliderDot.style.left = autoCheckbox.checked ? '20px' : '2px';
    });

    if (autoCheckbox.checked) {
      slider.style.background = '#2563eb';
      sliderDot.style.left = '20px';
    }

    autoToggle.appendChild(autoCheckbox);
    autoToggle.appendChild(slider);
    autoRow.appendChild(autoLabel);
    autoRow.appendChild(autoToggle);
    settingsPage.appendChild(apiLabel);
    settingsPage.appendChild(apiInput);
    settingsPage.appendChild(autoRow);

    // 选项卡切换
    const contentArea = document.createElement('div');
    contentArea.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0;';
    contentArea.appendChild(logPage);
    contentArea.appendChild(questionPage);
    contentArea.appendChild(settingsPage);

    const allPages = { log: logPage, question: questionPage, settings: settingsPage };
    const allTabs  = { log: logTab, question: questionTab, settings: settingsTab };

    function switchTab(active) {
      Object.values(allTabs).forEach(t => {
        t.style.color = '#a6adc8';
        t.style.borderBottom = 'none';
      });
      Object.values(allPages).forEach(p => { p.style.display = 'none'; });
      allTabs[active].style.color = '#89b4fa';
      allTabs[active].style.borderBottom = '2px solid #89b4fa';
      allPages[active].style.display = '';
    }

    logTab.addEventListener('click', () => switchTab('log'));
    questionTab.addEventListener('click', () => switchTab('question'));
    settingsTab.addEventListener('click', () => switchTab('settings'));

    panel.appendChild(titleBar);
    panel.appendChild(tabNav);
    panel.appendChild(contentArea);
    document.body.appendChild(panel);

    // 拖拽
    let dragging = false, offX, offY;
    titleBar.addEventListener('mousedown', (e) => {
      dragging = true;
      const rect = panel.getBoundingClientRect();
      offX = e.clientX - rect.left;
      offY = e.clientY - rect.top;
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      panel.style.left = (e.clientX - offX) + 'px';
      panel.style.top = (e.clientY - offY) + 'px';
      panel.style.right = 'auto';
    });
    window.addEventListener('mouseup', () => { dragging = false; });

    return { startBtn, detectBtn };
  }

  // ==================== 答题卡管理 ====================

  function buildAnswerSheet(total) {
    if (!questionGrid) return;
    questionGrid.innerHTML = '';
    appState.answeredSet.clear();
    appState.totalCount = total;

    for (let i = 1; i <= total; i++) {
      const cell = document.createElement('div');
      cell.style.cssText =
        'aspect-ratio:1;display:flex;align-items:center;justify-content:center;' +
        'border:2px solid #89b4fa;border-radius:8px;font-size:14px;font-weight:bold;' +
        'cursor:default;user-select:none;transition:background 0.2s;';
      cell.textContent = i;
      cell.dataset.question = i;
      cell.style.background = '#313244';
      cell.style.color = '#cdd6f4';
      questionGrid.appendChild(cell);
    }

    const answeredEl = document.getElementById('cx-answered-count');
    const totalEl = document.getElementById('cx-total-count');
    if (answeredEl) answeredEl.textContent = '0';
    if (totalEl) totalEl.textContent = String(total);

    logger.log(`答题卡已生成: ${total} 题`);
  }

  function markAnswered(index) {
    if (!index) return;
    appState.answeredSet.add(index);

    if (!questionGrid) return;
    const cell = questionGrid.querySelector(`[data-question="${index}"]`);
    if (cell) {
      cell.style.background = '#a6e3a1';
      cell.style.color = '#1e1e2e';
    }
    const answeredEl = document.getElementById('cx-answered-count');
    if (answeredEl) answeredEl.textContent = String(appState.answeredSet.size);
  }

  // ==================== Iframe 穿透 ====================

  function getCardsDocument() {
    const mainIframe = document.getElementById('iframe');
    if (!mainIframe) return null;
    try {
      return mainIframe.contentDocument || mainIframe.contentWindow.document;
    } catch (e) {
      return null;
    }
  }

  // 获取所有 work iframe（一个 cards 页面可能有多个题目 iframe）
  function getAllWorkIframes() {
    const cardsDoc = getCardsDocument();
    if (!cardsDoc) return [];

    const allIframes = cardsDoc.querySelectorAll('iframe');
    const result = [];

    for (const iframe of allIframes) {
      const src = iframe.getAttribute('src') || '';
      const dataSrc = iframe.getAttribute('_src') || '';
      const jobid = iframe.getAttribute('jobid') || '';

      const isWorkApi = src.includes('/mooc-ans/api/work') || dataSrc.includes('/mooc-ans/api/work') ||
                        src.includes('doHomeWorkNew') || dataSrc.includes('doHomeWorkNew');
      const isLocalWork = src.includes('index_004') || src.includes('index_002') ||
                          src.includes('index_003') || (src.includes('index.html') && jobid);

      if (isWorkApi || isLocalWork) {
        // 提取标题
        let title = '';
        try {
          const data = JSON.parse(iframe.getAttribute('data') || '{}');
          title = data.title || '';
        } catch (e) { /* ignore */ }
        result.push({ iframe, jobid, title });
      }
    }

    return result;
  }

  // 从单个 work iframe 获取题目文档
  function getWorkDocument(workIframe) {
    if (!workIframe) return null;
    try {
      const workLoaderDoc = workIframe.contentDocument || workIframe.contentWindow.document;
      if (!workLoaderDoc) return null;

      // 直接检查是否就是题目页面
      const tiMu = workLoaderDoc.querySelector('.TiMu');
      if (tiMu) return workLoaderDoc;

      // 否则再深入一层 frame_content
      const innerFrame = workLoaderDoc.getElementById('frame_content');
      if (innerFrame) {
        try {
          const innerDoc = innerFrame.contentDocument || innerFrame.contentWindow.document;
          if (innerDoc && innerDoc.querySelector('.TiMu')) return innerDoc;
        } catch (e) { /* cross-origin */ }
      }

      // 再检查是否有其他 iframe
      const subIframes = workLoaderDoc.querySelectorAll('iframe');
      for (const sf of subIframes) {
        try {
          const subDoc = sf.contentDocument || sf.contentWindow.document;
          if (subDoc && subDoc.querySelector('.TiMu')) return subDoc;
        } catch (e) { /* skip */ }
      }

      return null;
    } catch (e) {
      return null;
    }
  }

  // 保持向后兼容：获取第一个可用的题目文档
  function getWorkIframe() {
    const all = getAllWorkIframes();
    return all.length > 0 ? all[0].iframe : null;
  }

  function getInnerWorkDocument() {
    const workIframe = getWorkIframe();
    return getWorkDocument(workIframe);
  }

  // 获取当前页面所有可访问的题目文档
  function getAllWorkDocuments() {
    const workIframes = getAllWorkIframes();
    const docs = [];
    for (const item of workIframes) {
      const doc = getWorkDocument(item.iframe);
      if (doc && doc.querySelector('.TiMu.newTiMu')) {
        docs.push({ doc, title: item.title, jobid: item.jobid });
      }
    }
    return docs;
  }

  async function waitForWorkDocument(timeout = 20000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const doc = getInnerWorkDocument();
      if (doc && doc.querySelector('.TiMu.newTiMu')) return doc;
      await new Promise(r => setTimeout(r, 500));
    }
    return null;
  }

  // ==================== 题目解析 ====================

  function detectQuestionType(tiMuEl) {
    const typeLabel = tiMuEl.querySelector('.newZy_TItle');
    if (typeLabel) {
      const text = typeLabel.textContent.trim();
      if (text.includes('单选题')) return QuestionType.SINGLE_CHOICE;
      if (text.includes('多选题')) return QuestionType.MULTI_CHOICE;
      if (text.includes('判断题')) return QuestionType.TRUE_FALSE;
      if (text.includes('填空题')) return QuestionType.FILL_BLANK;
      if (text.includes('简答题') || text.includes('论述题') || text.includes('名词解释')) return QuestionType.SHORT_ANSWER;
      if (text.includes('阅读理解')) return QuestionType.READING_COMP;
    }

    // 通过 hidden input 判断
    const qidEl = tiMuEl.closest('.singleQuesId');
    if (qidEl) {
      const qid = qidEl.getAttribute('data');
      const typeInput = tiMuEl.ownerDocument.querySelector(`input[name="answertype${qid}"]`);
      if (typeInput) {
        const t = parseInt(typeInput.value, 10);
        if (t === 15) return QuestionType.READING_COMP;
        return t;
      }
    }

    // 通过 data 属性判断
    const dataVal = parseInt(tiMuEl.getAttribute('data'), 10);
    if (!isNaN(dataVal)) {
      if (dataVal === 15) return QuestionType.READING_COMP;
      return dataVal;
    }

    return null;
  }

  function extractQuestionText(tiMuEl) {
    const fontLabel = tiMuEl.querySelector('.font-cxsecret.fontLabel');
    if (!fontLabel) return '';
    // 获取所有段落文字，排除 newZy_TItle
    const typeLabel = fontLabel.querySelector('.newZy_TItle');
    let clone = fontLabel.cloneNode(true);
    const cloneLabel = clone.querySelector('.newZy_TItle');
    if (cloneLabel) cloneLabel.remove();
    return clone.textContent.trim();
  }

  function extractChoiceOptions(ulEl) {
    if (!ulEl) return [];
    const options = [];
    const items = ulEl.querySelectorAll('li');
    items.forEach((li) => {
      const numSpan = li.querySelector('.num_option, .num_option_dx');
      const letter = numSpan ? numSpan.getAttribute('data') : '';
      const textEl = li.querySelector('a.after p');
      const text = textEl ? textEl.textContent.trim() : '';
      if (letter) options.push({ letter, text });
    });
    return options;
  }

  function getQuestionId(tiMuEl) {
    const qidEl = tiMuEl.closest('.singleQuesId');
    if (qidEl) return qidEl.getAttribute('data');
    return null;
  }

  function parseChoiceQuestion(tiMuEl, doc) {
    const qid = getQuestionId(tiMuEl);
    const type = detectQuestionType(tiMuEl);
    const text = extractQuestionText(tiMuEl);
    const ul = tiMuEl.querySelector('ul.Zy_ulTop');
    const options = extractChoiceOptions(ul);
    const qtype = ul ? ul.getAttribute('qtype') : null;

    return {
      id: qid,
      type: type,
      typeLabel: QUESTION_TYPE_MAP[type] || '选择题',
      text: text,
      options: options,
      qtype: qtype,
      element: tiMuEl,
      isMulti: type === QuestionType.MULTI_CHOICE || qtype === '1',
    };
  }

  function parseFillBlankQuestion(tiMuEl, doc) {
    const qid = getQuestionId(tiMuEl);
    const text = extractQuestionText(tiMuEl);

    // 从每个 blankItemDiv 中精确提取编辑器名称，避免匹配到无关的 textarea
    const blankDivs = tiMuEl.querySelectorAll('.blankItemDiv');
    const editorNames = [];
    blankDivs.forEach(div => {
      const ta = div.querySelector('textarea[name^="answerEditor"]');
      if (ta) {
        const name = ta.getAttribute('name');
        // 只接受带空格编号后缀的编辑器名 (如 answerEditor4034372151)
        // 排除 answerEditor{qid} (无后缀，那是简答题编辑器)
        if (name && name !== ('answerEditor' + qid)) {
          editorNames.push(name);
        }
      }
    });

    return {
      id: qid,
      type: QuestionType.FILL_BLANK,
      typeLabel: '填空题',
      text: text,
      blanks: blankDivs.length,
      editorNames: editorNames,
      element: tiMuEl,
    };
  }

  function parseShortAnswerQuestion(tiMuEl, doc) {
    const qid = getQuestionId(tiMuEl);
    const text = extractQuestionText(tiMuEl);

    // 简答题编辑器 ID 格式: "answer" + questionId
    const editorId = 'answer' + qid;

    return {
      id: qid,
      type: QuestionType.SHORT_ANSWER,
      typeLabel: '简答题',
      text: text,
      editorId: editorId,
      element: tiMuEl,
    };
  }

  function parseReadingComprehension(tiMuEl, doc) {
    const qid = getQuestionId(tiMuEl);
    const text = extractQuestionText(tiMuEl);
    const subItems = tiMuEl.querySelectorAll('.readCompreHensionItem');
    const subQuestions = [];

    subItems.forEach((item, idx) => {
      const indexEl = item.querySelector('i.index');
      const indexText = indexEl ? indexEl.textContent.trim() : `(${idx + 1})`;

      // 判断子题类型
      let subType = QuestionType.SINGLE_CHOICE;
      if (indexText.includes('多选题')) subType = QuestionType.MULTI_CHOICE;
      else if (indexText.includes('填空题')) subType = QuestionType.FILL_BLANK;
      else if (indexText.includes('判断题')) subType = QuestionType.TRUE_FALSE;
      else if (indexText.includes('简答题')) subType = QuestionType.SHORT_ANSWER;

      // 子题 ID
      const childTypeInput = item.querySelector('input[name="readCompreHension-childType"]');
      const childIdInput = item.querySelector('input[name="readCompreHension-childId"]');
      const childId = childIdInput ? childIdInput.value : '';
      const compositeId = qid + (childId || ('sub' + idx));

      // 子题文本
      const textEl = item.querySelector('.clearfix p');
      const subText = textEl ? textEl.textContent.trim() : '';

      // 选项
      const ul = item.querySelector('ul.choice, ul.Zy_ulTop');
      const options = extractChoiceOptions(ul);
      const qtype = ul ? ul.getAttribute('qtype') : '0';

      subQuestions.push({
        id: compositeId,
        parentId: qid,
        type: subType,
        indexLabel: indexText,
        index: idx + 1,
        text: subText,
        options: options,
        qtype: qtype,
        element: item,
        isMulti: subType === QuestionType.MULTI_CHOICE || qtype === '1',
      });
    });

    return {
      id: qid,
      type: QuestionType.READING_COMP,
      typeLabel: '阅读理解',
      text: text,
      subQuestions: subQuestions,
      element: tiMuEl,
    };
  }

  function parseAllQuestions(workDoc) {
    const tiMuElements = workDoc.querySelectorAll('.TiMu.newTiMu');
    const questions = [];

    tiMuElements.forEach((tiMuEl, idx) => {
      const type = detectQuestionType(tiMuEl);
      if (type === null) return;

      let question;
      try {
        switch (type) {
          case QuestionType.SINGLE_CHOICE:
          case QuestionType.MULTI_CHOICE:
          case QuestionType.TRUE_FALSE:
            question = parseChoiceQuestion(tiMuEl, workDoc);
            break;
          case QuestionType.FILL_BLANK:
            question = parseFillBlankQuestion(tiMuEl, workDoc);
            break;
          case QuestionType.SHORT_ANSWER:
            question = parseShortAnswerQuestion(tiMuEl, workDoc);
            break;
          case QuestionType.READING_COMP:
            question = parseReadingComprehension(tiMuEl, workDoc);
            break;
          default:
            // 尝试按选择题解析
            question = parseChoiceQuestion(tiMuEl, workDoc);
        }
      } catch (e) {
        logger.error(`解析题目 ${idx + 1} 失败: ${e.message}`);
        return;
      }

      // 跳过无编辑器/无选项的题目（如已批阅页面）
      if (question.type === QuestionType.FILL_BLANK && question.editorNames.length === 0) {
        logger.warn(`填空题 ${question.id} 没有编辑器，跳过（可能已批阅）`);
        return;
      }
      if (question.type === QuestionType.SHORT_ANSWER && !workDoc.querySelector(`textarea#${question.editorId}`)) {
        logger.warn(`简答题 ${question.id} 没有编辑器，跳过（可能已批阅）`);
        return;
      }
      if ((question.type === QuestionType.SINGLE_CHOICE || question.type === QuestionType.MULTI_CHOICE ||
           question.type === QuestionType.TRUE_FALSE) && question.options.length === 0) {
        logger.warn(`选择题 ${question.id} 没有选项，跳过（可能已批阅）`);
        return;
      }

      question.index = idx + 1;
      questions.push(question);
      logger.log(`题目 ${question.index}: [${question.typeLabel}] ${question.text.substring(0, 80)}...`);
    });

    return questions;
  }

  // ==================== DeepSeek API ====================

  function gmFetch(url, options) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: options.method || 'POST',
        url,
        headers: options.headers || {},
        data: options.body || '',
        timeout: 60000,
        onload: (resp) => {
          resolve({
            ok: resp.status >= 200 && resp.status < 300,
            status: resp.status,
            json: () => JSON.parse(resp.responseText),
            text: () => resp.responseText,
          });
        },
        onerror: (err) => reject(new Error(`网络请求失败: ${JSON.stringify(err)}`)),
        ontimeout: () => reject(new Error('请求超时')),
      });
    });
  }

  function buildBatchPrompt(questions) {
    const systemMessage =
      '你是一个专业的学习助手，请回答以下题目。\n' +
      '输出规范（严格 JSON 格式）：\n' +
      '- 单选题/判断题：{"answers": [{"index": 1, "answer": "A"}]}，判断题答案用 "A"(正确) 或 "B"(错误)\n' +
      '- 多选题：{"answers": [{"index": 1, "answer": ["A", "C"]}]}\n' +
      '- 填空题：所有空格的答案放在一个 index 条目中，{"answers": [{"index": 1, "answer": ["答案1", "答案2", "答案3", ...]}]}，注意：一个填空题只对应一个 index，将所有空的答案放在同一个数组中\n' +
      '- 简答题：{"answers": [{"index": 1, "answer": "完整答案文字"}]}\n' +
      '- 阅读理解：{"answers": [{"index": 1, "answer": [{"subIndex": 1, "answer": "A"}, ...]}]}\n' +
      '- 只输出 JSON，不要任何其他文字、解释或 markdown 代码块。';

    let userMessage = '题目列表：\n\n';
    questions.forEach((q, i) => {
      userMessage += `题目 ${i + 1} [${q.typeLabel}]：${q.text}\n`;
      if (q.options && q.options.length > 0) {
        q.options.forEach(opt => {
          userMessage += `  ${opt.letter}. ${opt.text}\n`;
        });
      }
      if (q.type === QuestionType.FILL_BLANK) {
        userMessage += `  (共 ${q.blanks || 1} 个空，必须将所有答案放在同一个 answer 数组中，如 "answer": ["答案1", "答案2", ...])\n`;
      }
      if (q.type === QuestionType.READING_COMP && q.subQuestions) {
        q.subQuestions.forEach(subQ => {
          userMessage += `  ${subQ.indexLabel}: ${subQ.text}\n`;
          if (subQ.options && subQ.options.length > 0) {
            subQ.options.forEach(opt => {
              userMessage += `    ${opt.letter}. ${opt.text}\n`;
            });
          }
        });
      }
      userMessage += '\n';
    });
    userMessage += '请作答（只返回 JSON）：';

    return [
      { role: 'system', content: systemMessage },
      { role: 'user', content: userMessage },
    ];
  }

  async function callDeepSeek(messages) {
    const apiKey = apiInput?.value?.trim();
    if (!apiKey) {
      throw new Error('未设置 DeepSeek API Key，请在设置选项卡中填写');
    }

    logger.log('正在调用 DeepSeek API...');

    const response = await gmFetch(DEEPSEEK_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages,
        temperature: 0,
        max_tokens: 2048,
        stream: false,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`API 请求失败 (${response.status}): ${errText}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '';
    logger.log(`API 原始回复: ${content.substring(0, 200)}...`);
    return data;
  }

  function parseAIResponse(data) {
    let content = data.choices?.[0]?.message?.content?.trim() || '';
    if (!content) throw new Error('AI 返回内容为空');

    // 去掉 markdown 代码块
    let jsonMatch = content.match(/```(?:json)?\s*([\s\S]*?)```/);
    let jsonStr = jsonMatch ? jsonMatch[1].trim() : content;

    // 提取 JSON 对象
    jsonMatch = jsonStr.match(/\{[\s\S]*\}/);
    jsonStr = jsonMatch ? jsonMatch[0] : jsonStr;

    logger.log(`解析 JSON: ${jsonStr.substring(0, 200)}...`);

    const result = JSON.parse(jsonStr);
    if (!result.answers || !Array.isArray(result.answers)) {
      throw new Error(`AI 返回缺少 answers 字段: ${content}`);
    }

    return result.answers;
  }

  // ==================== 答案填写 ====================

  function fillChoiceAnswer(tiMuEl, answerLabel, isMulti) {
    const labels = Array.isArray(answerLabel) ? answerLabel : [answerLabel];
    const results = [];

    for (const label of labels) {
      // 查找对应选项 span
      const numSpan = tiMuEl.querySelector(
        `.num_option[data="${label}"], .num_option_dx[data="${label}"]`
      );
      if (!numSpan) {
        logger.warn(`未找到选项: ${label}`);
        continue;
      }

      // 找到父级 li 并点击触发 addChoice/addMultipleChoice
      const li = numSpan.closest('li');
      if (li) {
        li.click();
        results.push(label);
        logger.log(`已选择: ${label}`);
      }
    }

    return results;
  }

  function fillEditorContent(editorName, text, doc) {
    if (!editorName) {
      logger.warn('编辑器名称为空');
      return false;
    }

    // 方法1: 使用 UEditor API
    // UE 对象在 iframe window 的全局作用域中
    try {
      const win = doc.defaultView || doc.parentWindow;
      const UE = win.UE;
      if (UE) {
        const editor = UE.getEditor(editorName);
        if (editor && typeof editor.setContent === 'function') {
          editor.setContent(text);
          // 触发 contentChange 使 inpDiv 同步
          editor.fireEvent('contentChange');
          logger.log(`UEditor 填入: ${editorName} = ${text.substring(0, 50)}`);
          return true;
        }
      }
    } catch (e) {
      logger.warn(`UEditor API 失败: ${e.message}`);
    }

    // 方法2: 直接设置 textarea 值并触发事件
    const textarea = doc.querySelector(`textarea[name="${editorName}"], textarea#${editorName}`);
    if (textarea) {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype, 'value'
      ).set;
      nativeSetter.call(textarea, text);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true }));

      // 同步到对应的 inpDiv
      const inpDivId = editorName.replace('answerEditor', 'inpDiv');
      const inpDiv = doc.getElementById(inpDivId);
      if (inpDiv) {
        inpDiv.textContent = '';
        const p = doc.createElement('p');
        p.textContent = text;
        inpDiv.appendChild(p);
      }

      logger.log(`直接填入: ${editorName} = ${text.substring(0, 50)}`);
      return true;
    }

    logger.warn(`未找到编辑器: ${editorName}`);
    return false;
  }

  function fillFillBlankAnswers(question, answers, doc) {
    // 标准化为数组
    const answerList = Array.isArray(answers) ? answers : [answers];

    if (question.editorNames.length === 0) {
      logger.warn(`填空题 ${question.id} 没有找到编辑器`);
      return;
    }

    for (let i = 0; i < question.editorNames.length; i++) {
      // 如果 AI 返回的答案不够，用最后一个答案填充剩余的空
      const text = i < answerList.length ? answerList[i] : answerList[answerList.length - 1];
      fillEditorContent(question.editorNames[i], text, doc);
    }

    logger.log(`填空题 ${question.id} 已填 ${question.editorNames.length} 个空`);
  }

  function fillShortAnswerAnswer(question, text, doc) {
    const editorId = question.editorId || ('answer' + question.id);
    fillEditorContent(editorId, text, doc);
  }

  function fillReadingAnswers(question, subAnswers, doc) {
    for (const subA of subAnswers) {
      const subQ = question.subQuestions.find(sq => sq.index === subA.subIndex);
      if (!subQ) continue;

      switch (subQ.type) {
        case QuestionType.SINGLE_CHOICE:
        case QuestionType.TRUE_FALSE:
        case QuestionType.MULTI_CHOICE:
          fillChoiceAnswer(subQ.element, subA.answer, subQ.isMulti);
          break;
        case QuestionType.FILL_BLANK:
          fillFillBlankAnswers(subQ, subA.answer, doc);
          break;
        case QuestionType.SHORT_ANSWER:
          fillShortAnswerAnswer(subQ, subA.answer, doc);
          break;
      }
    }
  }

  // ==================== 导航 ====================

  function findNextChapterWithWork() {
    const catalogItems = document.querySelectorAll('#coursetree .posCatalog_select');
    const currentChapterId = document.querySelector('#curChapterId')?.value;

    let foundCurrent = false;
    for (const item of catalogItems) {
      const idMatch = item.id.match(/^cur(\d+)$/);
      if (!idMatch) continue;
      const chapterId = idMatch[1];

      if (foundCurrent) {
        const hasTask = item.querySelector('.orangeNew, .catalog_points_yi');
        if (hasTask) {
          const name = item.querySelector('.posCatalog_name')?.textContent?.trim() || '';
          return { chapterId, name, element: item };
        }
      }
      if (chapterId === currentChapterId) {
        foundCurrent = true;
      }
    }
    return null;
  }

  async function navigateToChapter(chapterId) {
    const item = document.querySelector(`#cur${chapterId} .posCatalog_name`);
    if (item) {
      item.click();
      logger.log(`导航到章节: ${chapterId}`);
      return true;
    }
    logger.warn(`未找到章节: ${chapterId}`);
    return false;
  }

  // ---- 卡片级别导航（章节内多卡片切换） ----
  // 卡片标签在外层页面的 #prev_tab 中，不在 iframe 内！

  function getCardList() {
    const items = document.querySelectorAll('#prev_tab .prev_ul li[cardid]');
    const cards = [];
    items.forEach(li => {
      const cardId = li.getAttribute('cardid');
      const name = li.querySelector('.spanText')?.textContent?.trim() || li.getAttribute('title') || '';
      const isActive = li.classList.contains('active');
      const num = li.querySelector('.num')?.textContent?.trim() || '';
      cards.push({ cardId, name, num, isActive, element: li });
    });
    return cards;
  }

  function getCurrentCardIndex() {
    const items = document.querySelectorAll('#prev_tab .prev_ul li[cardid]');
    for (let i = 0; i < items.length; i++) {
      if (items[i].classList.contains('active')) return i;
    }
    return -1;
  }

  function findNextCardWithWork() {
    const cards = getCardList();
    if (cards.length === 0) return null;
    const currentIdx = getCurrentCardIndex();
    for (let i = currentIdx + 1; i < cards.length; i++) {
      return cards[i];
    }
    return null;
  }

  async function switchToCard(cardIndex) {
    const cards = getCardList();
    if (cardIndex < 0 || cardIndex >= cards.length) return false;

    const card = cards[cardIndex];
    if (card.isActive) return true;

    logger.log(`切换到卡片: ${card.name} (${card.num})`);
    card.element.click();
    // 等 iframe 加载：轮询检测 cards.html 中的 contentDocument 是否变化
    await new Promise(r => setTimeout(r, 1000));
    // 简单等待足够时间让页面渲染
    return true;
  }

  // ---- 综合检测：在当前章节所有卡片中寻找所有题目 ----

  async function findAllWorkInCurrentChapter() {
    // 直接在当前页面查找所有 work iframe
    const allDocs = getAllWorkDocuments();
    if (allDocs.length > 0) {
      logger.log(`当前页面发现 ${allDocs.length} 个题目区块`);
      for (const item of allDocs) {
        logger.log(`  - ${item.title || '(无标题)'}`);
      }
      return allDocs;
    }

    // 如果没有找到，尝试切换卡片
    const cards = getCardList();
    if (cards.length === 0) return [];

    for (let i = 0; i < cards.length; i++) {
      if (i > 0) await switchToCard(i);

      const docs = getAllWorkDocuments();
      if (docs.length > 0) {
        logger.log(`在卡片 "${cards[i].name}" 中发现 ${docs.length} 个题目区块`);
        return docs;
      }
    }

    return [];
  }

  // 向后兼容：返回第一个题目文档
  async function findWorkInCurrentChapter() {
    const all = await findAllWorkInCurrentChapter();
    return all.length > 0 ? all[0].doc : null;
  }

  async function findWorkAcrossChapters() {
    // 首先在当前章节的所有卡片中查找
    const docs = await findAllWorkInCurrentChapter();
    if (docs.length > 0) return docs;

    // 如果当前章节没有，查找下一个章节
    logger.log('当前章节无题目，查找下一个章节...');
    const nextChapter = findNextChapterWithWork();
    if (!nextChapter) return [];

    await navigateToChapter(nextChapter.chapterId);
    await new Promise(r => setTimeout(r, 3000));

    return await findAllWorkInCurrentChapter();
  }

  // ==================== 答案映射 ====================

  // 将 AI 返回的原始答案列表映射到题目的实际答案
  // 关键：填空题只有一个题目但 AI 可能返回多条（每个空一条），需要合并
  function mapAIAnswersToQuestions(aiAnswers, questions) {
    const answerMap = new Map();

    // 初始化：填空题用空数组，其它用 null
    for (const q of questions) {
      answerMap.set(q.index, q.type === QuestionType.FILL_BLANK ? [] : null);
    }

    for (const a of aiAnswers) {
      const blockIdx = a.index - 1;
      const val = a.answer;

      if (blockIdx >= 0 && blockIdx < questions.length) {
        const q = questions[blockIdx];
        if (q.type === QuestionType.FILL_BLANK) {
          // 填空题：此条目可能包含部分或全部答案，作为起始数组
          const arr = Array.isArray(val) ? [...val] : [val];
          // 如果已有值（前面出界条目已追加），合并到后面
          const existing = answerMap.get(q.index);
          answerMap.set(q.index, existing.length > 0 ? [...existing, ...arr] : arr);
        } else {
          answerMap.set(q.index, val);
        }
      } else if (blockIdx >= questions.length) {
        // 出界条目：找到最近的一道填空题，追加到其答案数组
        for (let qi = questions.length - 1; qi >= 0; qi--) {
          if (questions[qi].type === QuestionType.FILL_BLANK) {
            const existing = answerMap.get(questions[qi].index);
            if (Array.isArray(existing)) {
              const toAdd = Array.isArray(val) ? val : [val];
              for (const item of toAdd) {
                existing.push(item);
              }
              answerMap.set(questions[qi].index, existing);
            }
            break;
          }
        }
      }
      // 忽略 blockIdx < 0 的条目
    }

    return answerMap;
  }

  // ==================== 主流程 ====================

  // 处理一组 work 文档中的所有题目（一个卡片内的所有题目区块）
  async function processWorkBlock(workDocs) {
    if (workDocs.length === 0) return false;

    // 解析所有题目
    let allQuestions = [];
    for (const item of workDocs) {
      const questions = parseAllQuestions(item.doc);
      if (questions.length === 0) {
        logger.warn(`题目区块 "${item.title}" 未解析到题目，跳过`);
        continue;
      }
      const baseIndex = allQuestions.length;
      questions.forEach((q, i) => { q.index = baseIndex + i + 1; });
      logger.log(`区块 "${item.title}": ${questions.length} 题`);
      allQuestions = allQuestions.concat(questions);
    }

    if (allQuestions.length === 0) return false;

    // 构建答题卡
    appState.questions = allQuestions;
    buildAnswerSheet(allQuestions.length);

    // 检测已答题目
    for (const q of allQuestions) {
      const answerInput = q.element.ownerDocument.querySelector(`input#answer${q.id}`);
      if (answerInput && answerInput.value) markAnswered(q.index);
    }

    logger.log(`本卡片共 ${allQuestions.length} 道题目`);

    // 按区块逐个处理：AI 调用 → 填写答案 → 保存
    for (const item of workDocs) {
      const blockQuestions = allQuestions.filter(q => q.element.ownerDocument === item.doc);
      if (blockQuestions.length === 0) continue;

      const workDoc = item.doc;
      const blockTitle = item.title || '题目';
      logger.log(`正在处理区块: ${blockTitle} (${blockQuestions.length} 题)`);

      try {
        const messages = buildBatchPrompt(blockQuestions);
        const data = await callDeepSeek(messages);
        const aiAnswers = parseAIResponse(data);
        const answerMap = mapAIAnswersToQuestions(aiAnswers, blockQuestions);

        for (const q of blockQuestions) {
          const answer = answerMap.get(q.index);
          if (answer === undefined) { logger.warn(`题目 ${q.index} 未获取到答案`); continue; }

          try {
            switch (q.type) {
              case QuestionType.SINGLE_CHOICE: case QuestionType.TRUE_FALSE: case QuestionType.MULTI_CHOICE:
                fillChoiceAnswer(q.element, answer, q.isMulti); break;
              case QuestionType.FILL_BLANK:
                fillFillBlankAnswers(q, answer, workDoc); break;
              case QuestionType.SHORT_ANSWER:
                fillShortAnswerAnswer(q, answer, workDoc); break;
              case QuestionType.READING_COMP:
                fillReadingAnswers(q, answer, workDoc); break;
              default: continue;
            }
            markAnswered(q.index);
          } catch (e) { logger.error(`题目 ${q.index} 填写失败: ${e.message}`); }
        }

        await saveWorkInDoc(workDoc);
      } catch (e) { logger.error(`区块 "${blockTitle}" 答题失败: ${e.message}`); }
    }

    logger.log('当前卡片所有题目处理完毕');
    return true;
  }

  async function detectAndParse() {
    logger.log('正在检测题目...');
    // 遍历所有卡片收集题目
    const cards = getCardList();
    let allQuestions = [];

    if (cards.length > 0) {
      for (let i = 0; i < cards.length; i++) {
        if (i > 0 || !cards[i].isActive) await switchToCard(i);
        const workDocs = getAllWorkDocuments();
        for (const item of workDocs) {
          const questions = parseAllQuestions(item.doc);
          if (questions.length > 0) {
            const baseIndex = allQuestions.length;
            questions.forEach((q, j) => { q.index = baseIndex + j + 1; });
            allQuestions = allQuestions.concat(questions);
          }
        }
      }
    } else {
      const workDocs = getAllWorkDocuments();
      for (const item of workDocs) {
        const questions = parseAllQuestions(item.doc);
        if (questions.length > 0) {
          const baseIndex = allQuestions.length;
          questions.forEach((q, j) => { q.index = baseIndex + j + 1; });
          allQuestions = allQuestions.concat(questions);
        }
      }
    }

    if (allQuestions.length === 0) {
      logger.warn('未检测到任何题目');
      return false;
    }

    appState.questions = allQuestions;
    buildAnswerSheet(allQuestions.length);
    logger.log(`共检测到 ${allQuestions.length} 道题目`);
    return true;
  }

  async function solveAllQuestions() {
    if (appState.questions.length === 0) {
      logger.warn('没有题目，请先检测题目');
      return false;
    }

    const groups = new Map();
    for (const q of appState.questions) {
      const doc = q.element.ownerDocument;
      if (!groups.has(doc)) groups.set(doc, []);
      groups.get(doc).push(q);
    }

    for (const [workDoc, questions] of groups) {
      try {
        const messages = buildBatchPrompt(questions);
        const data = await callDeepSeek(messages);
        const aiAnswers = parseAIResponse(data);
        const answerMap = mapAIAnswersToQuestions(aiAnswers, questions);

        for (const q of questions) {
          const answer = answerMap.get(q.index);
          if (answer === undefined) { logger.warn(`题目 ${q.index} 未获取到答案`); continue; }

          try {
            switch (q.type) {
              case QuestionType.SINGLE_CHOICE: case QuestionType.TRUE_FALSE: case QuestionType.MULTI_CHOICE:
                fillChoiceAnswer(q.element, answer, q.isMulti); break;
              case QuestionType.FILL_BLANK:
                fillFillBlankAnswers(q, answer, workDoc); break;
              case QuestionType.SHORT_ANSWER:
                fillShortAnswerAnswer(q, answer, workDoc); break;
              case QuestionType.READING_COMP:
                fillReadingAnswers(q, answer, workDoc); break;
              default: continue;
            }
            markAnswered(q.index);
          } catch (e) { logger.error(`题目 ${q.index} 填写失败: ${e.message}`); }
        }

        await saveWorkInDoc(workDoc);
      } catch (e) { logger.error(`答题失败: ${e.message}`); return false; }
    }

    logger.log('所有题目处理完毕');
    return true;
  }

  async function saveWorkInDoc(workDoc) {
    if (!workDoc) return;
    const saveBtn = workDoc.querySelector('#tempsave');
    if (saveBtn) {
      saveBtn.click();
      logger.log('已保存答案');
      await new Promise(r => setTimeout(r, 2000));
    }
  }

  async function saveWork() {
    const workDoc = getInnerWorkDocument();
    await saveWorkInDoc(workDoc);
  }

  async function autoAnswerLoop() {
    appState.running = true;
    logger.log('===== 自动答题开始 =====');

    while (appState.running) {
      // 获取当前章节所有卡片
      const cards = getCardList();
      let chapterHasWork = false;

      if (cards.length > 0) {
        // 有卡片标签：逐个扫描每个卡片
        for (let cardIdx = 0; cardIdx < cards.length; cardIdx++) {
          if (!appState.running) break;

          if (cardIdx > 0 || !cards[cardIdx].isActive) {
            await switchToCard(cardIdx);
            // 等 iframe 内的 work 内容加载
            await new Promise(r => setTimeout(r, 2000));
          }

          logger.log(`扫描卡片 ${cardIdx + 1}/${cards.length}: "${cards[cardIdx].name}"`);

          // 轮询获取 work 文档（work iframe 可能还在加载中）
          let workDocs = getAllWorkDocuments();
          if (workDocs.length === 0) {
            // 等几秒再试一次
            await new Promise(r => setTimeout(r, 2000));
            workDocs = getAllWorkDocuments();
          }

          if (workDocs.length === 0) {
            logger.log(`卡片 "${cards[cardIdx].name}" 无题目，跳过`);
            continue;
          }

          logger.log(`卡片 "${cards[cardIdx].name}" 发现 ${workDocs.length} 个题目区块`);
          chapterHasWork = true;
          await processWorkBlock(workDocs);
        }
      } else {
        // 无卡片标签：直接处理当前页面
        const workDocs = getAllWorkDocuments();
        if (workDocs.length > 0) {
          chapterHasWork = true;
          await processWorkBlock(workDocs);
        }
      }

      logger.log(`当前章节${cards.length > 0 ? '所有卡片' : ''}处理完毕`);

      // 导航到下一个有任务的章节
      const nextChapter = findNextChapterWithWork();
      if (!nextChapter) {
        logger.log('没有更多待做章节，自动答题结束');
        break;
      }

      logger.log(`导航到下一节: ${nextChapter.name}`);
      await navigateToChapter(nextChapter.chapterId);
      // 等页面加载完毕（#prev_tab 和 #iframe 就绪）
      await new Promise(r => setTimeout(r, 2000));
      // 轮询等卡片标签或正文出现
      for (let retry = 0; retry < 15; retry++) {
        const cards = getCardList();
        const iframe = document.getElementById('iframe');
        if (cards.length > 0 || (iframe && iframe.contentDocument && iframe.contentDocument.readyState === 'complete')) {
          await new Promise(r => setTimeout(r, 1000));
          break;
        }
        await new Promise(r => setTimeout(r, 1000));
      }
    }

    appState.running = false;
    startBtn.textContent = '启动答题';
    startBtn.style.background = '#2563eb';
    logger.log('===== 自动答题结束 =====');
  }

  // ==================== 初始化 ====================

  const { startBtn, detectBtn } = await createPanel();

  startBtn.addEventListener('click', async () => {
    if (appState.running) {
      appState.running = false;
      startBtn.textContent = '启动答题';
      startBtn.style.background = '#2563eb';
      logger.log('已停止');
      return;
    }
    startBtn.textContent = '停止';
    startBtn.style.background = '#f44336';
    autoAnswerLoop();
  });

  detectBtn.addEventListener('click', async () => {
    await detectAndParse();
  });

  // 自动答题
  if (await GM_getValue('cx_auto_answer', false)) {
    logger.log('自动答题已启用，等待页面就绪...');
    setTimeout(() => autoAnswerLoop(), 3000);
  }

  // 暴露 API 到全局
  window.__cxHelper = {
    detectAndParse,
    solveAllQuestions,
    autoAnswerLoop,
    getInnerWorkDocument,
    getCardsDocument,
    getWorkIframe,
    parseAllQuestions,
    fillChoiceAnswer,
    fillEditorContent,
    fillFillBlankAnswers,
    fillShortAnswerAnswer,
    fillReadingAnswers,
    findNextChapterWithWork,
    findNextCardWithWork,
    getAllWorkIframes,
    getAllWorkDocuments,
    getWorkDocument,
    processWorkBlock,
    mapAIAnswersToQuestions,
    findAllWorkInCurrentChapter,
    saveWorkInDoc,
    findWorkInCurrentChapter,
    findWorkAcrossChapters,
    switchToCard,
    getCardList,
    QuestionType,
    logger,
    get apiKey() { return apiInput?.value ?? ''; },
    get questions() { return appState.questions; },
    get state() { return appState; },
  };

  logger.log('超星助手已加载');
})();
