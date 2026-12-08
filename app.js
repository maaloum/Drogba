const $ = id => document.getElementById(id);
let total = 5250000;
const dayMs = 86400000;
let current;
let advanceCredit = 0;
let weeklyRate = 45000;
let biweeklyRate = 90000;
let paymentPeriodDays = 14;
let termWeeks = 125;

const today = () => {
  const date = new Date();
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
};
const format = amount => Math.round(amount).toLocaleString('en-US');
const weekLabel = count => count === 1 ? 'أسبوع واحد' : count === 2 ? 'أسبوعين' : count + ' أسابيع';
const errors = {
  'Try later': 'حاول لاحقاً',
  'Invalid login': 'بيانات الدخول غير صحيحة',
  'Login required': 'يلزم تسجيل الدخول',
  'Invalid date': 'تاريخ غير صالح',
  'Invalid record': 'سجل غير صالح',
  'Invalid amount': 'مبلغ غير صالح',
  'Invalid attachment': 'مرفق غير صالح',
  'File too large': 'الملف كبير جداً',
  'Payment proof required': 'إثبات الدفع مطلوب',
  'Invalid review': 'مراجعة غير صالحة',
  'Payment exceeds remaining amount': 'الدفعة تتجاوز المبلغ المتبقي',
  'Invalid leave duration': 'عدد أسابيع التوقف غير صالح',
  'Not found': 'غير موجود',
  'Not allowed': 'غير مسموح'
};

function months(date, count) {
  const value = new Date(date + 'T00:00:00Z');
  const day = value.getUTCDate();
  value.setUTCDate(1);
  value.setUTCMonth(value.getUTCMonth() + count);
  const end = new Date(value);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  value.setUTCDate(Math.min(day, end.getUTCDate()));
  return value.toISOString().slice(0, 10);
}

function plusDays(date, count) {
  return new Date(Date.parse(date) + count * dayMs).toISOString().slice(0, 10);
}

function checkBreakNotifications() {
  const panel = $('driverNotifications');
  panel.hidden = !current || current.role !== 'driver';
  if (panel.hidden) return;

  const notifications = [];
  const todayDate = today();
  for (const leave of current.records.filter(record => record.kind === 'leave' && record.status === 'approved' && Number.isSafeInteger(record.weeks) && record.weeks > 0)) {
    const endDate = plusDays(leave.day, leave.weeks * 7);
    if (todayDate >= leave.day && todayDate < endDate) {
      notifications.push({
        kind: 'start',
        title: todayDate === leave.day ? 'بدأت فترة التوقف اليوم' : 'فترة التوقف جارية',
        message: 'بدأ التوقف بتاريخ ' + leave.day + '، وتاريخ العودة هو ' + endDate + '.'
      });
    }

    const endWarningDate = plusDays(endDate, -1);
    if (todayDate >= endWarningDate && todayDate <= endDate) {
      notifications.push({
        kind: 'ending',
        title: todayDate === endWarningDate ? 'تنتهي فترة التوقف غداً' : 'تنتهي فترة التوقف اليوم',
        message: 'تاريخ العودة إلى العمل هو ' + endDate + '.'
      });
    }
  }

  const list = $('notificationList');
  list.replaceChildren();
  if (!notifications.length) {
    const empty = element('p', 'لا توجد تنبيهات حالية لفترات التوقف.');
    empty.className = 'empty';
    list.append(empty);
    return;
  }

  for (const notification of notifications) {
    const card = document.createElement('article');
    card.className = 'notice notice-' + notification.kind;
    card.append(element('strong', notification.title), element('p', notification.message));
    list.append(card);
  }
}

async function refreshBreakNotifications() {
  if (!current || current.role !== 'driver' || $('app').hidden) return;
  current = await api('data');
  checkBreakNotifications();
}

async function api(path, body) {
  const response = await fetch('/api/' + path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  let result;
  try {
    result = await response.json();
  } catch {
    result = { error: 'Invalid response' };
  }
  if (response.status === 401 && path !== 'login') {
    $('login').hidden = false;
    $('app').hidden = true;
    $('logout').hidden = true;
    $('topNav').hidden = true;
  }
  if (!response.ok) throw Error(result.error || 'Error');
  return result;
}

function showError(error) {
  $('message').textContent = errors[error.message] || error.message;
}

function safe(action) {
  return async event => {
    event?.preventDefault();
    $('message').textContent = '';
    try {
      await action(event);
    } catch (error) {
      showError(error);
    }
  };
}

function element(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

function tile(name, value, variant) {
  const node = document.createElement('div');
  node.className = 'tile' + (variant ? ' ' + variant : '');
  const label = element('small', name);
  const data = element('b', value);
  node.append(label, data);
  $('stats').append(node);
}

function svgElement(name, attributes = {}, value) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, attribute] of Object.entries(attributes)) node.setAttribute(key, attribute);
  if (value !== undefined) node.textContent = value;
  return node;
}

function renderPaymentChart(records) {
  const chart = $('paymentChart');
  chart.replaceChildren();
  const padding = 42, width = 520, height = 150;
  chart.append(svgElement('rect', { x: padding, y: 20, width, height, rx: 8, fill: '#f5f8f7' }));
  for (let i = 0; i <= 4; i++) {
    const y = 20 + height * i / 4;
    chart.append(
      svgElement('line', { x1: padding, y1: y, x2: padding + width, y2: y, stroke: '#dfe8e4', 'stroke-width': 1 }),
      svgElement('text', { x: padding - 6, y: y + 4, 'text-anchor': 'end', fill: '#71817d', 'font-size': 11 }, i === 0 ? '5.25م' : i === 4 ? '0' : '')
    );
  }
  const payments = records
    .filter(record => record.kind === 'payment' && record.status === 'approved')
    .sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id);
  let sum = 0;
  const points = payments.length
    ? payments.map(record => ({ day: record.day, value: sum += record.amount }))
    : [{ day: today(), value: 0 }];
  const x = index => padding + (points.length === 1 ? width / 2 : width * index / (points.length - 1));
  const y = amount => 20 + height - Math.max(0, amount) / total * height;
  let path = '';
  points.forEach((point, index) => {
    path += (index ? 'L' : 'M') + x(index) + ' ' + y(point.value) + ' ';
  });
  chart.append(
    svgElement('path', { d: path + ' L' + x(points.length - 1) + ' ' + (20 + height) + ' L' + x(0) + ' ' + (20 + height) + ' Z', fill: '#49d2a0', 'fill-opacity': .16 }),
    svgElement('path', { d: path, fill: 'none', stroke: '#14664f', 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
  );
  points.forEach((point, index) => {
    chart.append(
      svgElement('circle', { cx: x(index), cy: y(point.value), r: 4, fill: '#14664f', stroke: 'white', 'stroke-width': 2 }),
      svgElement('text', { x: x(index), y: 20 + height + 19, 'text-anchor': 'middle', fill: '#71817d', 'font-size': 10 }, point.day.slice(5))
    );
  });
  chart.append(svgElement('text', { x: padding, y: 218, fill: '#71817d', 'font-size': 11 }, payments.length ? 'المدفوعات المؤكدة' : 'لا توجد دفعات مؤكدة'));
}

function renderStatusChart(records) {
  const chart = $('statusChart');
  const legend = $('statusLegend');
  chart.replaceChildren();
  legend.replaceChildren();
  const counts = { approved: 0, pending: 0, rejected: 0 };
  for (const record of records) counts[record.status] = (counts[record.status] || 0) + 1;
  const count = records.length || 1;
  const radius = 54, circumference = 2 * Math.PI * radius;
  const colors = { approved: '#49b98d', pending: '#e2b84b', rejected: '#df7770' };
  const names = { approved: 'مؤكد / مسجل', pending: 'قيد المراجعة', rejected: 'مرفوض' };
  chart.append(svgElement('circle', { cx: 75, cy: 75, r: radius, fill: 'none', stroke: '#edf2f0', 'stroke-width': 22 }));
  let start = -90;
  for (const status of ['approved', 'pending', 'rejected']) {
    const fraction = counts[status] / count;
    chart.append(svgElement('circle', {
      cx: 75, cy: 75, r: radius, fill: 'none', stroke: colors[status], 'stroke-width': 22,
      'stroke-dasharray': fraction * circumference + ' ' + circumference,
      'stroke-dashoffset': -(start / 360 * circumference),
      transform: 'rotate(' + start + ' 75 75)'
    }));
    start += fraction * 360;
  }
  chart.append(
    svgElement('text', { x: 75, y: 71, 'text-anchor': 'middle', 'font-size': 25, 'font-weight': 700, fill: '#172b29' }, String(records.length)),
    svgElement('text', { x: 75, y: 91, 'text-anchor': 'middle', 'font-size': 11, fill: '#71817d' }, 'إجمالي السجلات')
  );
  for (const status of ['approved', 'pending', 'rejected']) {
    const row = document.createElement('div');
    row.className = 'legend-row';
    const label = document.createElement('span');
    const key = document.createElement('span');
    key.className = 'legend-key';
    key.style.background = colors[status];
    label.append(key, document.createTextNode(names[status]));
    row.append(label, element('b', String(counts[status])));
    legend.append(row);
  }
}

function renderTimeline(start, paid) {
  const box = $('timeline');
  box.replaceChildren();
  const items = start
    ? [['تسليم السيارة', start], ['نهاية مدة العقد (' + termWeeks + ' أسبوعاً)', plusDays(start, termWeeks * 7)], ['نهاية المهلة 30 شهراً', months(start, 30)]]
    : [['حالة العقد', 'لم يحدد تاريخ التسليم'], ['نسبة السداد', (paid / total * 100).toFixed(1) + '%'], ['حالة السداد', paid >= total ? 'اكتمل السداد' : 'قيد التنفيذ']];
  for (const [label, value] of items) {
    const node = document.createElement('div');
    node.className = 'timeline-item';
    node.append(element('small', label), element('b', value));
    box.append(node);
  }
}

function updateRecordFields() {
  const kind = $('recordForm').elements.kind.value;
  const isPayment = kind === 'payment';
  const isLeave = kind === 'leave';
  $('amountFields').hidden = !isPayment;
  $('paymentAmount').disabled = !isPayment;
  $('leaveFields').hidden = !isLeave;
  $('leaveWeeks').disabled = !isLeave;
  $('leaveWeeks').required = isLeave;
  $('leaveWeeks').max = termWeeks;
  $('dayLabel').textContent = isLeave ? 'تاريخ بدء التوقف' : 'التاريخ';
  $('noteLabel').textContent = isLeave ? 'ملاحظات حول العطلة أو التوقف' : 'التفاصيل (نوع الصيانة / مرجع التحويل)';
  $('recordForm').querySelector('button[type="submit"]').textContent = isLeave ? 'تسجيل إشعار التوقف' : 'إرسال للمراجعة';
  if (isLeave) {
    const weeks = Number($('leaveWeeks').value);
    const cost = weeks * weeklyRate;
    const shortfall = Math.max(0, cost - advanceCredit);
    $('vacationEstimate').textContent = 'تكلفة ' + weekLabel(weeks) + ': ' + format(cost) + ' أوقية • الرصيد المسبق اليوم: ' + format(advanceCredit) + ' أوقية • ' +
      (shortfall ? 'يلزم ' + format(shortfall) + ' أوقية إضافية' : 'الرصيد الحالي يغطي هذه المدة') +
      ' (قد يتغير الرصيد قبل الموعد مع استحقاق الأقساط كل أسبوعين).';
  }
}

function renderRecords() {
  if (!current) return;
  const search = $('recordSearch').value.trim().toLowerCase();
  const kind = $('kindFilter').value;
  const status = $('statusFilter').value;
  const names = { payment: 'دفعة', maintenance: 'صيانة', leave: 'إشعار توقف', incident: 'حادث / عطل' };
  const statuses = { pending: 'قيد المراجعة', approved: 'مؤكد', rejected: 'مرفوض' };
  const leaveStatuses = { pending: 'بانتظار موافقة المالك', approved: 'تمت الموافقة', rejected: 'مرفوض' };
  const records = current.records.filter(record =>
    (!kind || record.kind === kind) &&
    (!status || record.status === status) &&
    (!search || (names[record.kind] + ' ' + record.day + ' ' + record.note +
      (record.kind === 'payment' ? format(record.amount) : '') +
      (record.kind === 'leave' ? String(record.weeks || '') + ' أسبوع' : '')).toLowerCase().includes(search))
  );
  $('records').replaceChildren();
  if (!records.length) {
    const empty = element('div', 'لا توجد سجلات مطابقة');
    empty.className = 'empty';
    $('records').append(empty);
    return;
  }
  for (const record of records) {
    const entry = document.createElement('div');
    entry.className = 'entry';
    const header = document.createElement('div');
    header.className = 'entry-head';
    const details = record.kind === 'payment'
      ? ' • ' + format(record.amount) + ' • من أصل ' + format(total) + ' أوقية'
      : record.kind === 'leave' && record.weeks ? ' • ' + weekLabel(record.weeks) : '';
    const title = element('b', names[record.kind] + details + ' • ' + record.day);
    const state = element('span', (record.kind === 'leave' ? leaveStatuses : statuses)[record.status]);
    state.className = 'status ' + record.status;
    header.append(title, state);
    const note = element('p', record.note || 'بدون تفاصيل');
    note.className = 'entry-note';
    entry.append(header, note);
    if (record.hasFile) {
      const link = element('a', 'فتح المستند المرفق');
      link.href = '/api/file/' + record.id;
      link.target = '_blank';
      entry.append(link);
    }
    if (current.role === 'owner') {
      const actions = document.createElement('div');
      actions.className = 'actions';
      if (record.status === 'pending') {
        const reviewActions = record.kind === 'leave'
          ? [['approved', 'موافقة', ''], ['rejected', 'رفض', 'danger']]
          : [['approved', 'تأكيد', ''], ['rejected', 'رفض', 'danger']];
        for (const [reviewStatus, label, style] of reviewActions) {
          const button = element('button', label);
          if (style) button.className = style;
          button.onclick = safe(async () => {
            await api('review', { id: record.id, status: reviewStatus });
            await refresh();
          });
          actions.append(button);
        }
      }
      const remove = element('button', 'حذف');
      remove.className = 'danger';
      remove.onclick = safe(async () => {
        if (!confirm('حذف هذا السجل نهائياً؟')) return;
        await api('delete', { id: record.id });
        await refresh();
      });
      actions.append(remove);
      entry.append(actions);
    }
    $('records').append(entry);
  }
}

async function refresh() {
  current = await api('data');
  total = current.total;
  weeklyRate = current.weeklyRate;
  biweeklyRate = current.biweeklyRate;
  paymentPeriodDays = current.paymentPeriodDays;
  termWeeks = current.termWeeks;
  $('login').hidden = true;
  $('app').hidden = false;
  $('logout').hidden = false;
  $('topNav').hidden = false;
  $('settings').hidden = current.role !== 'owner';
  $('welcomeMessage').hidden = current.role !== 'driver';
  checkBreakNotifications();
  $('startForm').elements.start.value = current.start;
  $('recordForm').elements.day.value = today();

  const approvedPayments = current.records.filter(record => record.kind === 'payment' && record.status === 'approved');
  const paid = approvedPayments.reduce((sum, record) => sum + record.amount, 0);
  const remaining = Math.max(0, total - paid);
  const progress = Math.min(100, paid / total * 100);
  $('paid').textContent = format(paid) + ' أوقية';
  $('remainingHero').textContent = format(remaining) + ' أوقية';
  $('percent').textContent = progress.toFixed(1) + '%';
  $('ringPercent').textContent = progress.toFixed(1) + '%';
  $('progressRing').style.setProperty('--progress', progress * 3.6 + 'deg');
  $('stats').replaceChildren();
  tile('القيمة الأصلية للعقد', format(total) + ' أوقية');
  tile('المبلغ المتبقي', format(remaining) + ' أوقية');
  const remainingPayments = Math.ceil(remaining / biweeklyRate);
  tile('دفعات كل أسبوعين متبقية', remainingPayments ? remainingPayments + ' دفعة تقريباً' : '0');
  tile('الدفعات قيد المراجعة', format(current.records
    .filter(record => record.kind === 'payment' && record.status === 'pending')
    .reduce((sum, record) => sum + record.amount, 0)));

  let elapsedDays = 0;
  let elapsedPeriods = 0;
  let due = 0;
  if (current.start) {
    elapsedDays = Math.max(0, Math.floor((Date.parse(today()) - Date.parse(current.start)) / dayMs));
    elapsedPeriods = Math.floor(elapsedDays / paymentPeriodDays);
    const finalInstallment = total % biweeklyRate;
    due = Math.min(total, elapsedPeriods * biweeklyRate + (elapsedDays >= termWeeks * 7 ? finalInstallment : 0));
  }
  tile('الأسابيع المستحقة المدفوعة', weekLabel(Math.floor(Math.min(paid, due) / weeklyRate)));
  advanceCredit = Math.max(0, paid - due);
  tile('الرصيد المسبق', format(advanceCredit) + ' أوقية');
  tile('أسابيع التوقف المغطاة', weekLabel(Math.floor(advanceCredit / weeklyRate)));
  tile('المتأخرات', format(Math.max(0, due - paid)) + ' أوقية', 'tile-danger');
  if (current.start) {
    const nextDueDay = Math.min((elapsedPeriods + 1) * paymentPeriodDays, termWeeks * 7);
    tile('موعد الدفعة التالية', remaining === 0 ? 'اكتمل السداد' : plusDays(current.start, nextDueDay));
    tile('نهاية مدة العقد (' + termWeeks + ' أسبوعاً)', plusDays(current.start, termWeeks * 7));
    tile('نهاية المهلة 30 شهراً', months(current.start, 30));
    tile('أسابيع حتى نهاية المهلة', (Math.max(0, Date.parse(months(current.start, 30)) - Date.parse(today())) / (dayMs * 7)).toFixed(1));
  } else {
    tile('تاريخ العقد', 'لم يحدد بعد');
  }

  const lastMaintenance = current.records.find(record => record.kind === 'maintenance' && record.status === 'approved');
  $('maintenance').textContent = lastMaintenance ? 'آخر صيانة مؤكدة: ' + lastMaintenance.day : 'لا توجد صيانة مؤكدة بعد';
  updateRecordFields();
  renderPaymentChart(current.records);
  renderStatusChart(current.records);
  renderTimeline(current.start, paid);
  renderRecords();
}

$('recordForm').elements.kind.onchange = updateRecordFields;
$('leaveWeeks').oninput = updateRecordFields;
$('recordSearch').oninput = renderRecords;
$('kindFilter').onchange = renderRecords;
$('statusFilter').onchange = renderRecords;
setInterval(() => refreshBreakNotifications().catch(showError), 60000);

$('seedDemo').onclick = safe(async () => {
  if (!confirm('تحميل بيانات تجريبية؟ لن تتم الإضافة إلا مرة واحدة.')) return;
  const result = await api('seed-demo', {});
  await refresh();
  $('message').textContent = result.seeded ? 'تم تحميل البيانات التجريبية' : 'تم تحميل البيانات التجريبية سابقاً';
});

$('exportCsv').onclick = () => {
  if (!current) return;
  const names = { payment: 'دفعة', maintenance: 'صيانة', leave: 'توقف', incident: 'حادث / عطل' };
  const statuses = { pending: 'قيد المراجعة', approved: 'مؤكد', rejected: 'مرفوض' };
  const leaveStatuses = { pending: 'بانتظار موافقة المالك', approved: 'تمت الموافقة', rejected: 'مرفوض' };
  const rows = [
    ['التاريخ', 'النوع', 'المبلغ', 'المدة بالأسابيع', 'الحالة', 'التفاصيل'],
    ...current.records.map(record => [
      record.day,
      names[record.kind],
      record.amount || 0,
      record.weeks || '',
      (record.kind === 'leave' ? leaveStatuses : statuses)[record.status],
      record.note || ''
    ])
  ];
  const csv = '\ufeff' + rows.map(row => row.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'drogba-records.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

$('loginForm').onsubmit = safe(async event => {
  await api('login', Object.fromEntries(new FormData(event.target)));
  event.target.reset();
  await refresh();
});
$('logout').onclick = safe(async () => {
  await api('logout', {});
  location.reload();
});
$('startForm').onsubmit = safe(async event => {
  await api('start', Object.fromEntries(new FormData(event.target)));
  await refresh();
});
$('recordForm').onsubmit = safe(async event => {
  const values = Object.fromEntries(new FormData(event.target));
  const file = values.file;
  delete values.file;
  if (values.kind !== 'payment') values.amount = 0;
  if (values.kind !== 'leave') delete values.weeks;
  if (values.kind === 'payment' && !(file && file.size) && current.role !== 'owner') throw Error('Payment proof required');
  if (file && file.size) {
    if (file.size > 5e6) throw Error('File too large');
    values.file = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }
  await api('submit', values);
  event.target.reset();
  $('recordForm').elements.day.value = today();
  await refresh();
  $('message').textContent = values.kind === 'leave'
    ? 'تم إرسال طلب التوقف إلى المالك. سيظهر التنبيه بعد الموافقة.'
    : 'تم إرسال السجل للمراجعة';
});

updateRecordFields();
refresh().catch(error => {
  if (error.message !== 'Login required') showError(error);
});
