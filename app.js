// ==========================
// SEGURANÇA (MIDDLEWARE)
// ==========================
if (!localStorage.getItem('hrc_auth_token') && !sessionStorage.getItem('hrc_auth_token')) {
    window.location.href = 'login.html';
}

// ==========================
// CONFIGURAÇÕES GERAIS
// ==========================
const PENALTY_FEE = 0.02; // Multa 2%
const DAILY_INTEREST = 0.0033; // Juros 0,33% ao dia

// ==========================
// ESTADO DA APLICAÇÃO
// ==========================
const firebaseConfig = {
  apiKey: "AIzaSyBxLvYPA4ESwZUftTrlvJ3NNxWwqO0EgeY",
  authDomain: "hrc-imoveis.firebaseapp.com",
  projectId: "hrc-imoveis",
  storageBucket: "hrc-imoveis.firebasestorage.app",
  messagingSenderId: "627895479271",
  appId: "1:627895479271:web:e6e87ee0a7f05193f12b42",
  databaseURL: "https://hrc-imoveis-default-rtdb.firebaseio.com"
};

if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
}
const database = firebase.database();
const storage = firebase.storage();

let houses = [];
let systemUsers = [];
let notes = [];

// ==========================
// MIGRAÇÃO LOCAL -> NUVEM
// ==========================
function migrateLocalToCloud() {
    const localHouses = JSON.parse(localStorage.getItem('lumina_houses'));
    if (localHouses && localHouses.length > 0) {
        database.ref('lumina_houses').once('value', (snapshot) => {
            if (!snapshot.exists() || Object.keys(snapshot.val()).length === 0) {
                let housesObj = {};
                localHouses.forEach(h => housesObj[h.id] = h);
                database.ref('lumina_houses').set(housesObj);
            }
        });
    }

    const localUsers = JSON.parse(localStorage.getItem('hrc_users'));
    if (localUsers && localUsers.length > 0) {
        database.ref('hrc_users').once('value', (snapshot) => {
            if (!snapshot.exists() || Object.keys(snapshot.val()).length === 0) {
                let usersObj = {};
                localUsers.forEach(u => usersObj[u.id] = u);
                database.ref('hrc_users').set(usersObj);
            }
        });
    }
}
migrateLocalToCloud();

database.ref('lumina_houses').on('value', (snapshot) => {
    const val = snapshot.val() || {};
    houses = Object.values(val);
    renderApp();
});

database.ref('hrc_users').on('value', (snapshot) => {
    const val = snapshot.val() || {};
    systemUsers = Object.values(val);
    renderUserTable();
});

database.ref('hrc_notes').on('value', (snapshot) => {
    const val = snapshot.val() || {};
    notes = Object.values(val);
    if (typeof renderNotesGrid === 'function') renderNotesGrid();
    if (typeof checkNoteReminders === 'function') checkNoteReminders();
    if (typeof checkDueTodayNotifications === 'function') checkDueTodayNotifications(false);
});

function saveNotesToCloud() {
    let notesObj = {};
    notes.forEach(n => notesObj[n.id] = n);
    database.ref('hrc_notes').set(notesObj);
}

function saveHousesToCloud() {
    let housesObj = {};
    houses.forEach(h => housesObj[h.id] = h);
    database.ref('lumina_houses').set(housesObj);
}

function saveUsersToCloud() {
    let usersObj = {};
    systemUsers.forEach(u => usersObj[u.id] = u);
    database.ref('hrc_users').set(usersObj);
}
let currentMonthFilter = getCurrentMonthStr(); // Formato YYYY-MM

// ==========================
// ORDENAÇÃO E PRÓXIMO NÚMERO
// ==========================

// Extrai o número de "Casa 01", "casa 02", etc. Retorna Infinity se não encontrar número.
function extractHouseNum(numberStr) {
    if (!numberStr) return Infinity;
    const match = String(numberStr).match(/(\d+)/);
    return match ? parseInt(match[1], 10) : Infinity;
}

// Normaliza string para agrupar endereços
function normalizeAddr(str) {
    return (str || '').normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, ' ').trim();
}

// Retorna o menor número vago na sequência para o endereço informado (ex: se tem Casa 01 e Casa 03, retorna "Casa 02")
function getNextAvailableHouseNumber(address) {
    const targetAddr = normalizeAddr(address || '');
    const filteredHouses = targetAddr 
        ? houses.filter(h => normalizeAddr(h.address || '') === targetAddr)
        : houses;
        
    const usedNumbers = new Set(
        filteredHouses
            .map(h => extractHouseNum(h.number))
            .filter(n => Number.isFinite(n) && n > 0)
    );
    
    let nextNum = 1;
    while (usedNumbers.has(nextNum)) {
        nextNum++;
    }
    
    const padded = String(nextNum).padStart(2, '0');
    return `Casa ${padded}`;
}
let chartInstance = null;

// Elementos DOM
const tableBody = document.getElementById('houses-tbody');
const formHouse = document.getElementById('form-house');
const formPayment = document.getElementById('form-payment');

// ==========================
// INICIALIZAÇÃO
// ==========================
document.addEventListener('DOMContentLoaded', () => {
    updateDateDisplay();
    populateMonthFilter();
    renderApp();
    renderUserTable();
    setupEventListeners();
    
    // Mostra o nome do usuário logado no rodapé da sidebar
    const userNameElement = document.getElementById('logged-user-name');
    if (userNameElement) {
        userNameElement.textContent = localStorage.getItem('current_user') || 'Admin';
    }
    
    // Seção padrão
    switchSection('dashboard');

    // Inicializar PWA (Criar App), Notificações de Vencimento e Agenda & Notas
    initPWAAndInstallButton();
    initDueNotifications();
    initNotesAndAgenda();
});

function logout() {
    localStorage.removeItem('hrc_auth_token');
    sessionStorage.removeItem('hrc_auth_token');
    localStorage.removeItem('current_user');
    window.location.href = 'login.html';
}

// ==========================
// LÓGICA DE NEGÓCIO E RENDERIZAÇÃO
// ==========================

function getCurrentMonthStr() {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
}

function getTodayString() {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

// Calcula as informações da fatura de um mês específico
function calculateInvoice(house, monthStr) {
    const [year, month] = monthStr.split('-').map(Number);
    const dueDate = new Date(year, month - 1, house.dueDay); // Mês é 0-indexed
    dueDate.setHours(23, 59, 59, 999);
    
    let baseValue = parseFloat(house.rentValue);
    
    // Verifica se já existe um pagamento ou registro para esse mês
    let existingRecord = house.payments ? house.payments.find(p => p.month === monthStr) : null;
    
    let status = "Pendente";
    let penalty = 0;
    let interest = 0;
    let energy = existingRecord && existingRecord.energy ? parseFloat(existingRecord.energy) : 0;
    let energyTax = existingRecord && existingRecord.energyTax ? parseFloat(existingRecord.energyTax) : 0;
    let energyKwh = existingRecord && existingRecord.energyKwh ? parseFloat(existingRecord.energyKwh) : 0;
    let energyPrice = existingRecord && existingRecord.energyPrice ? parseFloat(existingRecord.energyPrice) : 0.95;
    
    let internet = house.hasInternet ? parseFloat(house.internetValue || 0) : 0;
    
    let total = baseValue + energy + internet;
    
    if (existingRecord && existingRecord.status === 'Pago') {
        return {
            status: 'Pago',
            dueDate,
            baseValue,
            energy,
            energyTax,
            energyKwh,
            energyPrice,
            internet,
            penalty: 0,
            interest: 0,
            total: parseFloat(existingRecord.amountPaid),
            payDate: existingRecord.payDate
        };
    }
    
    // Se não está pago, verifica atraso baseado na data REAL de hoje
    const today = new Date();
    today.setHours(0,0,0,0);
    const dueDateCompare = new Date(dueDate);
    dueDateCompare.setHours(0,0,0,0);
    
    if (today > dueDateCompare) {
        status = "Atrasado";
        const diffTime = Math.abs(today - dueDateCompare);
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        
        // Usa as taxas específicas da casa ou o padrão global se não existirem
        const pRate = (house.penaltyPct !== undefined && house.penaltyPct !== null && !isNaN(house.penaltyPct) ? house.penaltyPct : (PENALTY_FEE * 100)) / 100;
        const iRate = (house.interestPct !== undefined && house.interestPct !== null && !isNaN(house.interestPct) ? house.interestPct : (DAILY_INTEREST * 100)) / 100;

        penalty = baseValue * pRate;
        interest = baseValue * iRate * diffDays;
        total = baseValue + energy + internet + penalty + interest;
    }
    
    return {
        status, dueDate, baseValue, energy, energyTax, energyKwh, energyPrice, internet, penalty, interest, total
    };
}

function formatCurrency(val) {
    return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatDate(dateItem) {
    const d = new Date(dateItem);
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function renderApp() {
    renderTable();
    updateDashboard();
    if (typeof renderContractsTable === 'function') {
        renderContractsTable();
    }
    if (typeof checkDueTodayNotifications === 'function') {
        checkDueTodayNotifications(false);
    }
}

function saveData() {
    saveHousesToCloud();
}

function switchSection(section) {
    const dashboardWrapper = document.getElementById('dashboard-wrapper');
    const table = document.querySelector('.table-section');
    const luz = document.getElementById('luz-section');
    const internet = document.getElementById('internet-section');
    const contratos = document.getElementById('contratos-section');
    const notesSec = document.getElementById('notes-section');
    const users = document.getElementById('users-section');
    const headerRight = document.querySelector('.header-right');

    // Limpar ativos
    document.querySelectorAll('.nav-links li').forEach(li => li.classList.remove('active'));
    
    // Esconder tudo
    if (dashboardWrapper) dashboardWrapper.style.display = 'none';
    table.style.display = 'none';
    luz.style.display = 'none';
    if (internet) internet.style.display = 'none';
    if (contratos) contratos.style.display = 'none';
    if (notesSec) notesSec.style.display = 'none';
    users.style.display = 'none';
    headerRight.style.display = 'none';
    
    document.getElementById('page-title').textContent = section.charAt(0).toUpperCase() + section.slice(1);

    if (section === 'dashboard') {
        if (dashboardWrapper) dashboardWrapper.style.display = 'block';
        // Hide new house button on dashboard, or show it? Let's leave it hidden, so user has to go to Imóveis to add.
        // Actually, let's keep headerRight visible just in case, but Imóveis makes more sense.
        // We'll hide table and headerRight for dashboard.
        document.getElementById('menu-dashboard-link').parentElement.classList.add('active');
        document.getElementById('page-title').textContent = 'Dashboard Financeiro';
    } else if (section === 'imoveis') {
        table.style.display = 'block';
        headerRight.style.display = 'block';
        document.getElementById('menu-houses-link').parentElement.classList.add('active');
        document.getElementById('page-title').textContent = 'Seus Imóveis';
    } else if (section === 'luz') {
        luz.style.display = 'block';
        document.getElementById('menu-luz-link').parentElement.classList.add('active');
        document.getElementById('page-title').textContent = 'Controle de Energia';
    } else if (section === 'internet') {
        if (internet) internet.style.display = 'block';
        document.getElementById('menu-internet-link').parentElement.classList.add('active');
        document.getElementById('page-title').textContent = 'Internet Social';
        renderInternetTable();
    } else if (section === 'users') {
        users.style.display = 'block';
        document.getElementById('menu-users-link').parentElement.classList.add('active');
        document.getElementById('page-title').textContent = 'Gestão de Usuários';
    } else if (section === 'contratos') {
        if (contratos) contratos.style.display = 'block';
        document.getElementById('menu-contratos-link').parentElement.classList.add('active');
        document.getElementById('page-title').textContent = 'Contratos de Locação';
        renderContractsTable();
    } else if (section === 'notes') {
        if (notesSec) notesSec.style.display = 'block';
        document.getElementById('menu-notes-link').parentElement.classList.add('active');
        document.getElementById('page-title').textContent = 'Agenda & Notas';
        renderNotesGrid();
    }
}
function renderLuzTable() {
    const filterMonth = document.getElementById('luz-month-filter').value;
    const tbody = document.getElementById('luz-tbody');
    tbody.innerHTML = '';

    const sortedHouses = [...houses].sort((a, b) => extractHouseNum(a.number) - extractHouseNum(b.number));
    sortedHouses.forEach(house => {
        const invoice = calculateInvoice(house, filterMonth);
        
        // Tentar buscar kWh se gravado no record de pagamento
        let record = house.payments ? house.payments.find(p => p.month === filterMonth) : null;
        let kwhText = "---";
        if (record && record.energyKwh) {
            kwhText = record.energyKwh + " kWh";
        } else if (invoice.energy > 0) {
            // Se tem valor mas não gravou kWh no record (retroativo ou manual sem kwh), mostra só o valor
            kwhText = "(Manual)";
        }

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${house.number}</strong></td>
            <td>${house.tenant}</td>
            <td>${kwhText}</td>
            <td><strong>${formatCurrency(invoice.energy)}</strong></td>
            <td><span class="badge badge-${invoice.status}">${invoice.status}</span></td>
            <td>
                <button class="btn-icon" onclick="openEnergyModal('${house.id}', '${filterMonth}')" title="Editar Luz"><i class='bx bx-edit'></i></button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function openEnergyModal(id, month) {
    const house = houses.find(h => h.id === id);
    const invoice = calculateInvoice(house, month);
    
    document.getElementById('energy-house-id').value = id;
    document.getElementById('energy-month').value = month;
    document.getElementById('energy-house-number-display').textContent = `${house.number} - ${house.tenant}`;
    
    // Buscar se já tem kWh gravado
    let record = house.payments ? house.payments.find(p => p.month === month) : null;
    
    document.getElementById('energy-modal-kwh').value = record && record.energyKwh ? record.energyKwh : '';
    document.getElementById('energy-modal-price').value = record && record.energyPrice !== undefined ? record.energyPrice : 0.95;
    document.getElementById('energy-modal-tax').value = record && record.energyTax !== undefined ? record.energyTax : '0.00';
    document.getElementById('energy-modal-total-value').value = invoice.energy > 0 ? invoice.energy : '';
    
    document.getElementById('modal-energy').classList.add('active');
}

function handleEnergySubmit(e) {
    e.preventDefault();
    const id = document.getElementById('energy-house-id').value;
    const month = document.getElementById('energy-month').value;
    const kwh = parseFloat(document.getElementById('energy-modal-kwh').value) || 0;
    const price = parseFloat(document.getElementById('energy-modal-price').value) || 0.95;
    const tax = parseFloat(document.getElementById('energy-modal-tax').value) || 0;
    const totalEnergy = parseFloat(document.getElementById('energy-modal-total-value').value) || 0;
    
    const house = houses.find(h => h.id === id);
    if (!house.payments) house.payments = [];
    
    let record = house.payments.find(p => p.month === month);
    
    if (record) {
        record.energy = totalEnergy;
        record.energyKwh = kwh;
        record.energyPrice = price;
        record.energyTax = tax;
        // Se já estava pago, temos que atualizar o amountPaid total
        if (record.status === 'Pago') {
            // Recalcula o total baseado no aluguel base + multas ja gravadas + nova energia + internet
            const baseInvoice = calculateInvoice({...house, payments: house.payments.filter(p => p.month !== month)}, month);
            record.amountPaid = baseInvoice.baseValue + baseInvoice.penalty + baseInvoice.interest + totalEnergy + baseInvoice.internet;
        }
    } else {
        // Cria um record pendente só pra energia
        house.payments.push({
            month: month,
            status: 'Pendente',
            energy: totalEnergy,
            energyKwh: kwh,
            energyPrice: price,
            energyTax: tax,
            amountPaid: 0 // Ainda não pago
        });
    }
    
    document.getElementById('modal-energy').classList.remove('active');
    saveHousesToCloud();
    renderApp();
    renderLuzTable();
}

// ==========================
// INTERNET SOCIAL
// ==========================

function renderInternetTable() {
    const tbody = document.getElementById('internet-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const sortedHouses = [...houses].sort((a, b) => extractHouseNum(a.number) - extractHouseNum(b.number));
    sortedHouses.forEach(house => {
        const hasInternet = house.hasInternet || false;
        const internetVal = house.internetValue || 0;

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${house.number}</strong></td>
            <td>${house.tenant}</td>
            <td>
                <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
                    <input type="checkbox" onchange="toggleInternet('${house.id}', this.checked)" ${hasInternet ? 'checked' : ''} style="width: 18px; height: 18px; cursor: pointer;">
                    <span>${hasInternet ? 'Sim' : 'Não'}</span>
                </label>
            </td>
            <td>
                <input type="number" step="0.01" value="${internetVal}" onchange="updateInternetValue('${house.id}', this.value)" style="padding: 8px; border-radius: 4px; border: 1px solid var(--border); background: var(--bg-main); color: var(--text-main); width: 100px;" ${!hasInternet ? 'disabled' : ''}>
            </td>
            <td>
                <span class="badge ${hasInternet ? 'badge-Pago' : 'badge-Pendente'}">${hasInternet ? 'Ativa' : 'Inativa'}</span>
            </td>
        `;
        tbody.appendChild(tr);
    });

    if (document.getElementById('internet-section').style.display === 'block') {
        renderInternetAnimation();
    }
}

function toggleInternet(houseId, isChecked) {
    const house = houses.find(h => h.id === houseId);
    if (house) {
        house.hasInternet = isChecked;
        if (isChecked && (!house.internetValue || house.internetValue === 0)) {
            house.internetValue = 50; // default initial value
        }
        saveHousesToCloud();
        renderApp();
        renderInternetTable();
        renderInternetAnimation();
    }
}

function updateInternetValue(houseId, val) {
    const house = houses.find(h => h.id === houseId);
    if (house) {
        house.internetValue = parseFloat(val) || 0;
        saveHousesToCloud();
        renderApp();
        // não precisa renderizar a tabela inteira, mas garante atualizar o estado.
    }
}

// ==========================
// CONTRATOS
// ==========================
function renderContractsTable() {
    const tbody = document.getElementById('contratos-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const sortedHouses = [...houses].sort((a, b) => extractHouseNum(a.number) - extractHouseNum(b.number));
    sortedHouses.forEach(house => {
        const tr = document.createElement('tr');
        
        // Calculate contract dates
        const start = house.startDate ? new Date(house.startDate + 'T12:00:00') : new Date();
        const end = new Date(start);
        end.setMonth(end.getMonth() + 6);
        const startStr = formatDate(start);
        const endStr = formatDate(end);

        const today = new Date();
        today.setHours(12, 0, 0, 0);
        const diffDays = Math.ceil((end - today) / (1000 * 60 * 60 * 24));
        let endInfo = '';
        if (diffDays < 0) {
            endInfo = `<small style="display:block; color: var(--danger); font-weight: 600;">Vencido há ${Math.abs(diffDays)}d</small>`;
        } else if (diffDays === 0) {
            endInfo = `<small style="display:block; color: var(--warning); font-weight: 600;">Vence hoje</small>`;
        } else if (diffDays <= 30) {
            endInfo = `<small style="display:block; color: var(--warning); font-weight: 600;">Faltam ${diffDays}d</small>`;
        } else {
            endInfo = `<small style="display:block; color: var(--text-muted);">Faltam ${diffDays}d</small>`;
        }
        
        const hasContract = !!house.contractUrl;
        const statusBadge = hasContract ? `<span class="badge badge-Pago">Anexado</span>` : `<span class="badge badge-Pendente">Pendente</span>`;
        
        tr.innerHTML = `
            <td><strong>${house.number}</strong></td>
            <td>${house.tenant || 'Não informado'}</td>
            <td>${startStr}</td>
            <td><strong>${endStr}</strong>${endInfo}</td>
            <td>${statusBadge}</td>
            <td>
                <div style="display: flex; gap: 8px;">
                    <button class="btn-icon" style="color: var(--primary);" onclick="generateContractPDF('${house.id}')" title="Gerar Modelo PDF"><i class='bx bx-file-blank'></i></button>
                    <label class="btn-icon" style="color: var(--secondary); cursor: pointer; margin: 0;" title="Anexar Contrato Assinado">
                        <i class='bx bx-upload'></i>
                        <input type="file" style="display: none;" accept="application/pdf" onchange="handleUploadContract('${house.id}', this)">
                    </label>
                    ${hasContract ? `<button class="btn-icon" style="color: var(--success);" onclick="window.open('${house.contractUrl}', '_blank')" title="Ver Contrato"><i class='bx bx-link-external'></i></button>` : ''}
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function generateContractPDF(houseId) {
    const house = houses.find(h => h.id === houseId);
    if (!house) return;

    // Dates
    const start = house.startDate ? new Date(house.startDate + 'T12:00:00') : new Date();
    const end = new Date(start);
    end.setMonth(end.getMonth() + 6);
    
    const fullAddress = house.address
        ? `${house.address}${house.cep ? ` (CEP: ${house.cep})` : ''}`
        : '___________________';

    const penaltyPct = (house.penaltyPct !== undefined && house.penaltyPct !== null && !isNaN(house.penaltyPct))
        ? house.penaltyPct
        : (PENALTY_FEE * 100);
    const interestPct = (house.interestPct !== undefined && house.interestPct !== null && !isNaN(house.interestPct))
        ? house.interestPct
        : (DAILY_INTEREST * 100);

    document.getElementById('contract-tenant-name').textContent = house.tenant || '___________________';
    document.getElementById('contract-tenant-cpf').textContent = house.cpf || '___________________';
    const phoneEl = document.getElementById('contract-tenant-phone');
    if (phoneEl) phoneEl.textContent = house.phone || '___________________';
    document.getElementById('contract-house-name').textContent = house.number || '___________________';
    document.getElementById('contract-house-address').textContent = fullAddress;

    const rentEl = document.getElementById('contract-rent-value');
    if (rentEl) rentEl.textContent = formatCurrency(parseFloat(house.rentValue || 0));
    const dueEl = document.getElementById('contract-due-day');
    if (dueEl) dueEl.textContent = house.dueDay || '__';
    const penEl = document.getElementById('contract-penalty-pct');
    if (penEl) penEl.textContent = String(penaltyPct).replace('.', ',');
    const intEl = document.getElementById('contract-interest-pct');
    if (intEl) intEl.textContent = String(interestPct).replace('.', ',');
    
    document.getElementById('contract-start-date').textContent = start.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
    document.getElementById('contract-end-date').textContent = end.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
    
    document.getElementById('contract-current-date').textContent = new Date().toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
    document.getElementById('contract-sign-tenant-name').textContent = house.tenant || 'LOCATÁRIO';
    document.getElementById('contract-sign-tenant-cpf').textContent = house.cpf || '___________________';

    const template = document.getElementById('contract-pdf-template');
    const element = template.cloneNode(true);
    element.style.display = 'block';
    element.style.position = 'static';

    const opt = {
        margin:       0,
        filename:     `Contrato_${house.number.replace(/\s+/g, '_')}_${house.tenant.replace(/\s+/g, '_')}.pdf`,
        image:        { type: 'jpeg', quality: 0.98 },
        html2canvas:  { scale: 2, useCORS: true, letterRendering: true, scrollY: 0 },
        jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak:    { mode: ['avoid-all', 'css', 'legacy'] }
    };

    html2pdf().set(opt).from(element).save().then(() => {
        alert('Modelo de contrato gerado e baixado com sucesso!');
    });
}

function handleUploadContract(houseId, fileInput) {
    const file = fileInput.files[0];
    if (!file) return;

    const house = houses.find(h => h.id === houseId);
    if (!house) return;

    const storageRef = storage.ref();
    const contractRef = storageRef.child(`contracts/${houseId}_${Date.now()}.pdf`);

    // Feedback visual
    fileInput.parentElement.innerHTML = `<i class='bx bx-loader-alt bx-spin'></i>`;

    contractRef.put(file).then((snapshot) => {
        snapshot.ref.getDownloadURL().then((url) => {
            house.contractUrl = url;
            saveHousesToCloud();
            alert('Contrato anexado com sucesso!');
            renderContractsTable();
        });
    }).catch(error => {
        console.error("Erro ao fazer upload do contrato", error);
        alert('Erro ao anexar contrato. Verifique as permissões do Firebase Storage.');
        renderContractsTable();
    });
}

function renderInternetAnimation() {
    const topology = document.getElementById('internet-topology');
    const svgLines = document.getElementById('topology-lines');
    const nodesContainer = document.getElementById('topology-nodes');
    
    if (!topology || !svgLines || !nodesContainer || houses.length === 0) return;
    
    // Clear previous
    svgLines.innerHTML = '';
    // Keep only the tower
    nodesContainer.innerHTML = `
        <div class="topo-tower" id="topo-tower">
            <i class='bx bx-broadcast'></i>
        </div>
    `;
    
    const width = topology.clientWidth || 800; // fallback if hidden
    const height = topology.clientHeight || 350;
    const centerX = width / 2;
    const centerY = height / 2;
    
    // Calculate positions for houses in a circle/ellipse
    const radiusX = Math.min(width * 0.4, 300);
    const radiusY = Math.min(height * 0.35, 120);
    
    houses.forEach((house, index) => {
        const angle = (index / houses.length) * 2 * Math.PI - Math.PI / 2;
        const x = centerX + radiusX * Math.cos(angle);
        const y = centerY + radiusY * Math.sin(angle);
        
        // Add house node
        const node = document.createElement('div');
        node.className = `topo-house ${house.hasInternet ? 'active' : 'inactive'}`;
        node.style.left = `${x}px`;
        node.style.top = `${y}px`;
        node.innerHTML = `
            <i class='bx bx-home-alt'></i>
            <div class="topo-house-label">${house.number}</div>
        `;
        nodesContainer.appendChild(node);
        
        // Add SVG line
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', centerX);
        line.setAttribute('y1', centerY);
        line.setAttribute('x2', x);
        line.setAttribute('y2', y);
        line.setAttribute('class', house.hasInternet ? 'topo-line-active' : 'topo-line-inactive');
        svgLines.appendChild(line);
    });
}

// Window resize to redraw
window.addEventListener('resize', () => {
    if (document.getElementById('internet-section').style.display === 'block') {
        renderInternetAnimation();
    }
});

// ==========================
// TABELA E DASHBOARD
// ==========================

function renderTable() {
    const searchText = document.getElementById('search-input').value.toLowerCase();
    const statusFilter = document.getElementById('status-filter').value;
    const filterMonth = document.getElementById('month-filter').value;
    
    const housesGrid = document.getElementById('houses-grid');
    if (!housesGrid) return;
    
    housesGrid.innerHTML = '';
    housesGrid.className = ''; // Remove default grid
    
    const groups = {};
    
    houses.forEach(house => {
        if (searchText && !house.number.toLowerCase().includes(searchText) && !house.tenant.toLowerCase().includes(searchText)) {
            return;
        }
        
        const invoice = calculateInvoice(house, filterMonth);
        
        if (statusFilter !== 'all' && invoice.status !== statusFilter) {
            return;
        }
        
        const isLate = invoice.status === 'Atrasado';
        
        const card = document.createElement('div');
        card.className = `house-card status-${invoice.status}`;
        
        card.innerHTML = `
            <div class="house-card-header">
                <div class="house-card-icon">
                    <i class='bx bx-home-alt'></i>
                </div>
                <div class="house-card-title">
                    <h3>${house.number}</h3>
                    <span class="badge badge-${invoice.status}">${invoice.status}</span>
                </div>
            </div>
            
            <div class="house-card-body">
                <div class="hc-info-row">
                    <i class='bx bx-user'></i>
                    <div>
                        <strong>${house.tenant}</strong>
                        <small>${house.phone}</small>
                    </div>
                </div>
                <div class="hc-info-row">
                    <i class='bx bx-calendar'></i>
                    <div>
                        <strong class="${isLate ? 'text-danger' : ''}">${formatDate(invoice.dueDate)}</strong>
                        <small>Vencimento</small>
                    </div>
                </div>
                
                <div class="hc-finance">
                    <div class="hc-finance-item">
                        <small>Aluguel${invoice.energy > 0 ? ' + Luz' : ''}${invoice.internet > 0 ? ' + Net' : ''}</small>
                        <strong>${formatCurrency(invoice.baseValue)} ${invoice.energy > 0 ? `+ ${formatCurrency(invoice.energy)}` : ''} ${invoice.internet > 0 ? `+ ${formatCurrency(invoice.internet)}` : ''}</strong>
                    </div>
                    <div class="hc-finance-item total">
                        <small>Total Final</small>
                        <strong>${formatCurrency(invoice.total)}</strong>
                    </div>
                </div>
            </div>
            
            <div class="house-card-actions">
                <div class="hc-actions-left">
                    <button class="btn-icon" style="color: #25D366;" onclick="openShareModal('${house.id}', '${filterMonth}')" title="Enviar Whats"><i class='bx bxl-whatsapp'></i></button>
                    ${invoice.status !== 'Pago' ? 
                    `<button class="btn-icon pay" style="color: var(--success);" onclick="openPaymentModal('${house.id}', '${filterMonth}')" title="Registrar Pagamento"><i class='bx bx-dollar-circle'></i></button>` 
                    : `<button class="btn-icon text-warning" onclick="revertPayment('${house.id}', '${filterMonth}')" title="Cancelar Pagamento"><i class='bx bx-undo'></i></button>`}
                </div>
                <div class="hc-actions-right">
                    <button class="btn-icon" onclick="editHouse('${house.id}')" title="Editar"><i class='bx bx-edit' ></i></button>
                    <button class="btn-icon delete" onclick="deleteHouse('${house.id}')" title="Excluir"><i class='bx bx-trash' ></i></button>
                </div>
            </div>
        `;
        
        const baseAddress = house.address ? house.address.trim() : '';
        const baseCep = house.cep ? house.cep.trim() : '';
        let displayAddr = baseAddress ? `${baseAddress}${baseCep ? ' (CEP: '+baseCep+')' : ''}` : 'Endereço Não Informado';
        
        const normalizeStr = (str) => str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, ' ');
        const normalizedDisplayAddr = normalizeStr(displayAddr);
        
        let foundKey = Object.keys(groups).find(k => normalizeStr(k) === normalizedDisplayAddr);
        
        if (foundKey) {
            displayAddr = foundKey;
        }
        
        if (!groups[displayAddr]) groups[displayAddr] = [];
        card.dataset.houseNumber = house.number;
        groups[displayAddr].push(card);
    });
    
    for (const [address, cards] of Object.entries(groups)) {
        const groupContainer = document.createElement('div');
        groupContainer.className = 'address-group';
        
        const header = document.createElement('div');
        header.className = 'address-group-header';
        header.innerHTML = `<h3><i class='bx bx-map'></i> ${address}</h3>`;
        groupContainer.appendChild(header);
        
        const gridInner = document.createElement('div');
        gridInner.className = 'houses-grid-inner';
        cards.sort((a, b) => extractHouseNum(a.dataset.houseNumber) - extractHouseNum(b.dataset.houseNumber));
        cards.forEach(c => gridInner.appendChild(c));
        
        groupContainer.appendChild(gridInner);
        housesGrid.appendChild(groupContainer);
    }
}

function updateDashboard() {
    let totalReceber = 0;
    let totalRecebido = 0;
    let totalAtraso = 0;
    let totalFaturamento = 0;
    let compAluguel = 0;
    let compLuz = 0;
    let compInternet = 0;
    let compMultas = 0;
    let lateAlertsHtml = "";
    
    const filterSelect = document.getElementById('dashboard-month-filter');
    const filterMonth = filterSelect && filterSelect.value ? filterSelect.value : getCurrentMonthStr();
    
    houses.forEach(house => {
        const invoice = calculateInvoice(house, filterMonth);
        totalFaturamento += invoice.total;
        compAluguel += invoice.baseValue;
        compLuz += invoice.energy;
        compInternet += invoice.internet;
        compMultas += invoice.penalty + invoice.interest;
        
        if (invoice.status === 'Pago') {
            totalRecebido += invoice.total;
        } else if (invoice.status === 'Atrasado') {
            totalAtraso += invoice.total;
            totalReceber += invoice.total;
            
            lateAlertsHtml += `
                <li>
                    <div class="late-info">
                        <strong class="text-danger">${house.number} - ${house.tenant}</strong>
                        <span>Venceu em: ${formatDate(invoice.dueDate)}</span>
                    </div>
                    <div class="late-amount text-danger">
                        ${formatCurrency(invoice.total)}
                    </div>
                </li>
            `;
        } else {
            totalReceber += invoice.total;
            
            // Faltam 3 dias ou menos pra vencer?
            const today = new Date();
            today.setHours(0,0,0,0);
            const diffTime = invoice.dueDate - today;
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
            
            if (diffDays <= 3 && diffDays >= 0) {
                lateAlertsHtml += `
                <li>
                    <div class="late-info">
                        <strong class="text-warning">${house.number} - ${house.tenant}</strong>
                        <span>Vence em ${diffDays} dia(s)</span>
                    </div>
                    <div class="late-amount text-warning">
                        ${formatCurrency(invoice.total)}
                    </div>
                </li>
            `;
            }
        }
    });
    
    if (document.getElementById('val-faturamento')) document.getElementById('val-faturamento').textContent = formatCurrency(totalFaturamento);
    document.getElementById('val-receber').textContent = formatCurrency(totalReceber);
    document.getElementById('val-recebido').textContent = formatCurrency(totalRecebido);
    document.getElementById('val-atraso').textContent = formatCurrency(totalAtraso);
    
    if (document.getElementById('val-comp-aluguel')) document.getElementById('val-comp-aluguel').textContent = formatCurrency(compAluguel);
    if (document.getElementById('val-comp-luz')) document.getElementById('val-comp-luz').textContent = formatCurrency(compLuz);
    if (document.getElementById('val-comp-internet')) document.getElementById('val-comp-internet').textContent = formatCurrency(compInternet);
    if (document.getElementById('val-comp-multas')) document.getElementById('val-comp-multas').textContent = formatCurrency(compMultas);
    
    const alertsList = document.getElementById('alerts-list');
    if (lateAlertsHtml === "") {
        alertsList.innerHTML = `<li style="justify-content:center; color:var(--text-muted);">Nenhum alerta pendente.</li>`;
    } else {
        alertsList.innerHTML = lateAlertsHtml;
    }
    
    renderChart();
}

function updateAddressDatalist() {
    const dataList = document.getElementById('address-suggestions');
    if (!dataList) return;
    dataList.innerHTML = '';
    
    const normalizeStr = (str) => str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, ' ');
    const seen = new Set();
    const uniqueAddresses = [];
    
    houses.forEach(h => {
        if (!h.address || h.address.trim() === '') return;
        const norm = normalizeStr(h.address);
        if (!seen.has(norm)) {
            seen.add(norm);
            uniqueAddresses.push(h.address.trim());
        }
    });
    
    uniqueAddresses.forEach(address => {
        const option = document.createElement('option');
        option.value = address;
        dataList.appendChild(option);
    });
}

// ==========================
// EVENTOS E MODAIS
// ==========================

function setupEventListeners() {
    document.getElementById('btn-new-house').addEventListener('click', () => {
        document.getElementById('form-house').reset();
        document.getElementById('house-id').value = '';
        document.getElementById('modal-house-title').textContent = "Cadastrar Imóvel";
        updateAddressDatalist();
        document.getElementById('house-number').value = getNextAvailableHouseNumber('');
        document.getElementById('modal-house').classList.add('active');
    });

    const onAddressChange = (e) => {
        const address = e.target.value;
        const houseId = document.getElementById('house-id').value;
        
        // Se for novo cadastro, sugere o próximo número vago do endereço
        if (!houseId) {
            const numInput = document.getElementById('house-number');
            if (!numInput.value || /^casa\s*\d*$/i.test(numInput.value.trim())) {
                numInput.value = getNextAvailableHouseNumber(address);
            }
        }
        
        if (!address) return;
        // Preenche o CEP se já existir imóvel com este endereço
        const existingHouse = houses.find(h => normalizeAddr(h.address) === normalizeAddr(address) && h.cep && h.cep.trim() !== '');
        if (existingHouse) {
            document.getElementById('house-cep').value = existingHouse.cep;
        }
    };

    document.getElementById('house-address').addEventListener('change', onAddressChange);
    document.getElementById('house-address').addEventListener('input', onAddressChange);

    // Atualiza a data de início para hoje automaticamente ao alterar o nome do locatário
    const tenantInput = document.getElementById('tenant-name');
    if (tenantInput) {
        tenantInput.addEventListener('input', (e) => {
            const houseId = document.getElementById('house-id').value;
            if (!houseId) return;
            const formEl = document.getElementById('form-house');
            const origTenant = (formEl.dataset.originalTenant || '').trim().toLowerCase();
            const origStartDate = formEl.dataset.originalStartDate || '';
            const currentTenant = e.target.value.trim().toLowerCase();

            if (currentTenant && currentTenant !== origTenant) {
                document.getElementById('start-date').value = getTodayString();
            } else if (currentTenant === origTenant && origStartDate) {
                document.getElementById('start-date').value = origStartDate;
            }
        });
    }

    document.getElementById('close-modal-house').addEventListener('click', () => {
        document.getElementById('modal-house').classList.remove('active');
    });
    
    document.getElementById('close-modal-payment').addEventListener('click', () => {
        document.getElementById('modal-payment').classList.remove('active');
    });
    
    document.getElementById('search-input').addEventListener('input', renderTable);
    document.getElementById('status-filter').addEventListener('change', renderTable);
    document.getElementById('month-filter').addEventListener('change', renderTable);

    formHouse.addEventListener('submit', handleHouseSubmit);
    formPayment.addEventListener('submit', handlePaymentSubmit);
    document.getElementById('form-energy-modal').addEventListener('submit', handleEnergySubmit);
    
    document.getElementById('close-modal-energy').addEventListener('click', () => {
        document.getElementById('modal-energy').classList.remove('active');
    });

    const updateEnergyModalTotal = () => {
        const kwh = parseFloat(document.getElementById('energy-modal-kwh').value) || 0;
        const price = parseFloat(document.getElementById('energy-modal-price').value) || 0;
        const tax = parseFloat(document.getElementById('energy-modal-tax').value) || 0;
        if (kwh > 0 || tax > 0) {
            document.getElementById('energy-modal-total-value').value = ((kwh * price) + tax).toFixed(2);
        } else {
            document.getElementById('energy-modal-total-value').value = '';
        }
    };
    
    document.getElementById('energy-modal-kwh').addEventListener('input', updateEnergyModalTotal);
    document.getElementById('energy-modal-price').addEventListener('input', updateEnergyModalTotal);
    document.getElementById('energy-modal-tax').addEventListener('input', updateEnergyModalTotal);
    
    // Menu links
    document.getElementById('menu-dashboard-link').addEventListener('click', (e) => { e.preventDefault(); switchSection('dashboard'); });
    document.getElementById('menu-houses-link').addEventListener('click', (e) => { e.preventDefault(); switchSection('imoveis'); }); 
    document.getElementById('menu-luz-link').addEventListener('click', (e) => { e.preventDefault(); switchSection('luz'); });
    document.getElementById('menu-internet-link').addEventListener('click', (e) => { e.preventDefault(); switchSection('internet'); });
    if(document.getElementById('menu-contratos-link')) document.getElementById('menu-contratos-link').addEventListener('click', (e) => { e.preventDefault(); switchSection('contratos'); });
    if(document.getElementById('menu-notes-link')) document.getElementById('menu-notes-link').addEventListener('click', (e) => { e.preventDefault(); switchSection('notes'); });
    document.getElementById('menu-users-link').addEventListener('click', (e) => { e.preventDefault(); switchSection('users'); });
    document.getElementById('btn-logout').addEventListener('click', logout);

    document.getElementById('luz-month-filter').addEventListener('change', renderLuzTable);
    if(document.getElementById('dashboard-month-filter')) document.getElementById('dashboard-month-filter').addEventListener('change', updateDashboard);
    
    document.getElementById('close-modal-share').addEventListener('click', () => {
        document.getElementById('modal-share').classList.remove('active');
    });

    document.getElementById('btn-copy-pix').addEventListener('click', () => {
        const input = document.getElementById('pix-payload-input');
        input.select();
        document.execCommand('copy');
        alert('Código PIX copiado para a área de transferência!');
    });

    document.getElementById('btn-whatsapp-confirm').addEventListener('click', handleWhatsAppSend);
    document.getElementById('btn-generate-pdf').addEventListener('click', handleDownloadPDF);
    if(document.getElementById('btn-generate-pdf-luz')) document.getElementById('btn-generate-pdf-luz').addEventListener('click', handleDownloadPDFLuz);

    const calcUpdateEnergy = () => {
        const kwh = parseFloat(document.getElementById('energy-kwh').value) || 0;
        const price = parseFloat(document.getElementById('energy-price').value) || 0;
        const tax = parseFloat(document.getElementById('energy-tax').value) || 0;
        if (kwh > 0 || tax > 0) {
            const totalEnergyR$ = (kwh * price) + tax;
            document.getElementById('energy-value').value = totalEnergyR$.toFixed(2);
        } else {
            document.getElementById('energy-value').value = '';
        }
        updateFinalTotal();
    };

    const updateFinalTotal = () => {
        const hId = document.getElementById('pay-house-id').value;
        const month = document.getElementById('pay-month').value;
        const house = houses.find(h => h.id === hId);
        if (house) {
            const invoice = calculateInvoice(house, month);
            const valEnergia = parseFloat(document.getElementById('energy-value').value) || 0;
            const calcTotal = invoice.baseValue + invoice.penalty + invoice.interest + valEnergia;
            document.getElementById('pay-total-final').textContent = formatCurrency(calcTotal);
        }
    };

    document.getElementById('energy-kwh').addEventListener('input', calcUpdateEnergy);
    document.getElementById('energy-price').addEventListener('input', calcUpdateEnergy);
    document.getElementById('energy-tax').addEventListener('input', calcUpdateEnergy);
    document.getElementById('energy-value').addEventListener('input', updateFinalTotal);

    // Toggle Sidebar Mobile
    const btnToggle = document.getElementById('btn-toggle-sidebar');
    const sidebar = document.querySelector('.sidebar');
    const overlay = document.getElementById('sidebar-overlay');

    if (btnToggle && sidebar && overlay) {
        const toggleSidebar = () => {
            sidebar.classList.toggle('active');
            overlay.classList.toggle('active');
        };

        btnToggle.addEventListener('click', toggleSidebar);
        overlay.addEventListener('click', toggleSidebar);

        // Fechar ao clicar em links (importante no mobile)
        document.querySelectorAll('.nav-links li a').forEach(link => {
            link.addEventListener('click', () => {
                sidebar.classList.remove('active');
                overlay.classList.remove('active');
            });
        });
    }
}

function handleHouseSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('house-id').value;
    const houseData = {
        number: document.getElementById('house-number').value,
        tenant: document.getElementById('tenant-name').value,
        cpf: document.getElementById('tenant-cpf') ? document.getElementById('tenant-cpf').value.trim() : '',
        phone: document.getElementById('tenant-phone').value,
        address: document.getElementById('house-address') ? document.getElementById('house-address').value.trim() : '',
        cep: document.getElementById('house-cep') ? document.getElementById('house-cep').value.trim() : '',
        dueDay: parseInt(document.getElementById('due-day').value),
        startDate: document.getElementById('start-date').value,
        rentValue: parseFloat(document.getElementById('rent-value').value),
        penaltyPct: document.getElementById('penalty-pct').value === "" ? 0 : parseFloat(document.getElementById('penalty-pct').value),
        interestPct: document.getElementById('interest-pct').value === "" ? 0 : parseFloat(document.getElementById('interest-pct').value),
        payments: []
    };

    if (id) {
        // Edit
        const idx = houses.findIndex(h => h.id === id);
        const previousHouse = houses[idx];
        const prevTenant = (previousHouse.tenant || '').trim().toLowerCase();
        const newTenant = (houseData.tenant || '').trim().toLowerCase();

        // Se o nome do locatário mudou, garante atualização da data de início para hoje
        if (newTenant && newTenant !== prevTenant && houseData.startDate === previousHouse.startDate) {
            houseData.startDate = getTodayString();
        }

        houseData.id = id;
        houseData.payments = previousHouse.payments || [];
        houses[idx] = houseData;
    } else {
        // New
        houseData.id = Date.now().toString();
        if (!houseData.number || houseData.number.trim() === '') {
            houseData.number = getNextAvailableHouseNumber(houseData.address);
        }
        houses.push(houseData);
    }

    document.getElementById('modal-house').classList.remove('active');
    saveHousesToCloud();
    renderApp();
}

function deleteHouse(id) {
    if (confirm("Tem certeza que deseja excluir este imóvel e todo o seu histórico financeiro?")) {
        houses = houses.filter(h => h.id !== id);
        saveHousesToCloud();
        renderApp();
    }
}

function editHouse(id) {
    const house = houses.find(h => h.id === id);
    if (!house) return;

    const formEl = document.getElementById('form-house');
    formEl.dataset.originalTenant = house.tenant || '';
    formEl.dataset.originalStartDate = house.startDate || '';
    
    document.getElementById('house-id').value = house.id;
    document.getElementById('house-number').value = house.number;
    document.getElementById('tenant-name').value = house.tenant;
    if (document.getElementById('tenant-cpf')) document.getElementById('tenant-cpf').value = house.cpf || '';
    document.getElementById('tenant-phone').value = house.phone;
    if (document.getElementById('house-address')) document.getElementById('house-address').value = house.address || '';
    if (document.getElementById('house-cep')) document.getElementById('house-cep').value = house.cep || '';
    document.getElementById('due-day').value = house.dueDay;
    document.getElementById('start-date').value = house.startDate;
    document.getElementById('rent-value').value = house.rentValue;
    document.getElementById('penalty-pct').value = house.penaltyPct !== undefined && house.penaltyPct !== null && !isNaN(house.penaltyPct) ? house.penaltyPct : "2.00";
    document.getElementById('interest-pct').value = house.interestPct !== undefined && house.interestPct !== null && !isNaN(house.interestPct) ? house.interestPct : "0.33";
    
    document.getElementById('modal-house-title').textContent = "Editar Imóvel";
    updateAddressDatalist();
    document.getElementById('modal-house').classList.add('active');
}

window.openPaymentModal = function(id, month) {
    const house = houses.find(h => h.id === id);
    const invoice = calculateInvoice(house, month);
    
    document.getElementById('pay-house-id').value = house.id;
    document.getElementById('pay-month').value = month;
    
    document.getElementById('pay-house-number').textContent = house.number + ' - ' + house.tenant;
    const [y, m] = month.split('-');
    document.getElementById('pay-month-name').textContent = `${m}/${y}`;
    
    document.getElementById('pay-base').textContent = formatCurrency(invoice.baseValue);
    
    const feesRow = document.getElementById('pay-fees-row');
    if (invoice.penalty > 0 || invoice.interest > 0) {
        feesRow.style.display = 'flex';
        document.getElementById('pay-fees').textContent = formatCurrency(invoice.penalty + invoice.interest);
    } else {
        feesRow.style.display = 'none';
    }
    
    // Buscar se já tem record para carregar inputs de energia específicos
    let record = house.payments ? house.payments.find(p => p.month === month) : null;
    document.getElementById('energy-kwh').value = record && record.energyKwh ? record.energyKwh : '';
    document.getElementById('energy-price').value = record && record.energyPrice !== undefined ? record.energyPrice : 0.95;
    document.getElementById('energy-tax').value = record && record.energyTax !== undefined ? record.energyTax : '0.00';
    
    document.getElementById('energy-value').value = invoice.energy > 0 ? invoice.energy : '';
    document.getElementById('pay-total-final').textContent = formatCurrency(invoice.total);
    
    document.getElementById('modal-payment').classList.add('active');
}

function handlePaymentSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('pay-house-id').value;
    const month = document.getElementById('pay-month').value;
    const energyVal = parseFloat(document.getElementById('energy-value').value) || 0;
    
    const house = houses.find(h => h.id === id);
    
    if (!house.payments) house.payments = [];
    
    // Calcula invoice mas substitui a energia informada
    const tempInvoice = calculateInvoice({
        ...house,
        payments: [] // Calcula fingindo q nao ta pago
    }, month);
    
    const amountPaid = tempInvoice.baseValue + tempInvoice.penalty + tempInvoice.interest + energyVal + tempInvoice.internet;
    
    // Remove if exist
    house.payments = house.payments.filter(p => p.month !== month);
    
    const kwhVal = parseFloat(document.getElementById('energy-kwh').value) || 0;
    const priceVal = parseFloat(document.getElementById('energy-price').value) || 0.95;
    const taxVal = parseFloat(document.getElementById('energy-tax').value) || 0;

    house.payments.push({
        month: month,
        status: 'Pago',
        energy: energyVal,
        energyKwh: kwhVal,
        energyPrice: priceVal,
        energyTax: taxVal,
        amountPaid: amountPaid,
        payDate: getTodayString()
    });
    
    document.getElementById('modal-payment').classList.remove('active');
    saveHousesToCloud();
    renderApp();
    if (document.getElementById('luz-section').style.display !== 'none') {
        renderLuzTable();
    }
}

window.revertPayment = function(id, month) {
    if(confirm("Deseja cancelar o recebimento dessa fatura? Ela voltará para pendente/atrasada.")){
        const house = houses.find(h => h.id === id);
        if (house && house.payments) {
            house.payments = house.payments.filter(p => p.month !== month);
            saveHousesToCloud();
            renderApp();
        }
    }
}

// ==========================
// UTILITÁRIOS
// ==========================

function updateDateDisplay() {
    const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    const todayStr = new Date().toLocaleDateString('pt-BR', options);
    document.getElementById('current-date').textContent = todayStr.charAt(0).toUpperCase() + todayStr.slice(1);
}

function populateMonthFilter() {
    const select = document.getElementById('month-filter');
    const selectLuz = document.getElementById('luz-month-filter');
    const selectDashboard = document.getElementById('dashboard-month-filter');
    const today = new Date();
    let currentY = today.getFullYear();
    let currentM = today.getMonth() + 1; // 1-12
    
    // Mostra os ultimos 2 meses, o atual, e o proximo.
    for (let i = -2; i <= 1; i++) {
        let d = new Date(currentY, currentM - 1 + i, 1);
        let valStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        let labelStr = d.toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' });
        labelStr = labelStr.charAt(0).toUpperCase() + labelStr.slice(1); // Maiuscula
        
        const option = document.createElement('option');
        option.value = valStr;
        option.textContent = labelStr;
        
        const optionLuz = option.cloneNode(true);
        const optionDashboard = option.cloneNode(true);

        if (i === 0) {
            option.selected = true;
            optionLuz.selected = true;
            optionDashboard.selected = true;
        }
        select.appendChild(option);
        selectLuz.appendChild(optionLuz);
        if(selectDashboard) selectDashboard.appendChild(optionDashboard);
    }
}

// ==========================
// WHATSAPP E PIX
// ==========================

// Função de CRC16 CCITT (0xFFFF) - Padronizada para PIX
function crc16(data) {
    let crc = 0xFFFF;
    const poly = 0x1021;
    for (let i = 0; i < data.length; i++) {
        let b = data.charCodeAt(i);
        crc ^= (b << 8);
        for (let j = 0; j < 8; j++) {
            if ((crc & 0x8000) !== 0) {
                crc = ((crc << 1) ^ poly);
            } else {
                crc <<= 1;
            }
        }
    }
    return (crc & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');
}

function generatePixPayload(amount) {
    const key = "85221619091"; // CPF original
    const name = "HENRIQUE ROCHA CLAVIJO";
    const city = "PORTO ALEGRE";
    const desc = "***"; // TXID reservado para 'não informado' - Mais compatível

    // TLV Helper
    const tlv = (tag, value) => {
        const valStr = String(value);
        const len = valStr.length.toString().padStart(2, '0');
        return `${tag}${len}${valStr}`;
    };

    // Merchant Account Information (Tag 26)
    const merchantInfo = tlv("00", "br.gov.bcb.pix") + tlv("01", key);

    let payload = 
        tlv("00", "01") + 
        tlv("26", merchantInfo) + 
        tlv("52", "0000") + 
        tlv("53", "986") + 
        tlv("54", amount.toFixed(2)) + 
        tlv("58", "BR") + 
        tlv("59", name) + 
        tlv("60", city) + 
        tlv("62", tlv("05", desc)) + 
        "6304";

    return payload + crc16(payload);
}

window.openShareModal = function(id, month) {
    const house = houses.find(h => h.id === id);
    if (!house) return;
    const invoice = calculateInvoice(house, month);
    
    document.getElementById('share-tenant-name').textContent = house.tenant;
    const [y, m] = month.split('-');
    document.getElementById('share-month-label').textContent = `${m}/${y}`;
    
    const pixCode = generatePixPayload(invoice.total);
    document.getElementById('pix-payload-input').value = pixCode;
    
    // QR Code Image via API (ECC=M para melhor leitura)
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&ecc=M&margin=1&data=${encodeURIComponent(pixCode)}`;
    document.getElementById('pix-qrcode').src = qrUrl;
    
    // Guardar dados pro envio do Whats
    window.currentReportData = { 
        house, 
        invoice, 
        pixCode,
        monthStr: `${m}/${y}`
    };
    
    document.getElementById('modal-share').classList.add('active');
};

function handleWhatsAppSend() {
    const { house, invoice, pixCode, monthStr } = window.currentReportData;
    
    // Preparar mensagem de texto
    let message = `*RELATÓRIO DE ALUGUEL - ${monthStr}*\n\n`;
    message += `🏠 *Imóvel:* ${house.number}\n`;
    message += `👤 *Inquilino:* ${house.tenant}\n\n`;
    message += `💰 *Valor Base:* ${formatCurrency(invoice.baseValue)}\n`;
    
    if (invoice.energy > 0) {
        const baseEnergy = invoice.energy - invoice.energyTax;
        if (baseEnergy > 0) {
            if (invoice.energyKwh > 0 && invoice.energyPrice > 0) {
                message += `⚡ *Energia (${invoice.energyKwh} kWh):* ${formatCurrency(baseEnergy)}\n`;
            } else {
                message += `⚡ *Energia:* ${formatCurrency(baseEnergy)}\n`;
            }
        }
        if (invoice.energyTax > 0) {
            message += `💡 *Taxas Equatorial:* ${formatCurrency(invoice.energyTax)}\n`;
        }
    }
    
    if (invoice.penalty > 0) message += `⚠ *Multa:* ${formatCurrency(invoice.penalty)}\n`;
    if (invoice.interest > 0) message += `📈 *Juros Diários:* ${formatCurrency(invoice.interest)}\n`;
    if (invoice.internet > 0) message += `🌐 *Internet Social:* ${formatCurrency(invoice.internet)}\n`;
    message += `\n💵 *TOTAL A PAGAR:* *${formatCurrency(invoice.total)}*\n\n`;
    message += `🏦 *DADOS PARA PAGAMENTO (PIX):*\n`;
    message += `Fav: Henrique Rocha Clavijo\n`;
    message += `CPF: 852.216.190-91 (Banco Itaú)\n\n`;
    message += `*PIX COPIA E COLA:* \n\`${pixCode}\`\n\n`;
    message += `_Por favor, após o pagamento, envie o comprovante por aqui._`;

    const cleanPhone = house.phone.replace(/\D/g, '');
    const finalPhone = cleanPhone.length === 11 ? '55' + cleanPhone : cleanPhone;
    const waUrl = `https://wa.me/${finalPhone}?text=${encodeURIComponent(message)}`;

    // Tentar usar Web Share API se disponível (Móvel)
    if (navigator.share && navigator.canShare) {
        // Precisamos gerar o PDF primeiro para compartilhar o arquivo
        const template = document.getElementById('invoice-pdf-template');
        fillPdfTemplate(house, invoice, pixCode, monthStr);
        
        const element = template.cloneNode(true);
        element.style.display = 'block';
        element.style.position = 'static';

        const opt = {
            margin: 0,
            image: { type: 'jpeg', quality: 0.98 },
            html2canvas: { scale: 2, useCORS: true, letterRendering: true, scrollY: 0 },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
        };

        // Gerar blob e compartilhar
        html2pdf().set(opt).from(element).outputPdf('blob').then(blob => {
            const file = new File([blob], `Fatura_${house.number}_${monthStr.replace(/\//g, '-')}.pdf`, { type: 'application/pdf' });
            
            if (navigator.canShare({ files: [file] })) {
                navigator.share({
                    files: [file],
                    title: `Fatura ${house.number}`,
                    text: message
                }).catch(() => {
                    // Fallback se o usuário cancelar ou der erro
                    window.open(waUrl, '_blank');
                });
            } else {
                window.open(waUrl, '_blank');
            }
        });
    } else {
        // Fallback padrão Desktop: Abre link do Whats e usuário anexa o PDF baixado
        window.open(waUrl, '_blank');
    }
}

function fillPdfTemplate(house, invoice, pixCode, monthStr) {
    document.getElementById('pdf-current-date').textContent = new Date().toLocaleDateString('pt-BR');
    document.getElementById('pdf-tenant-name').textContent = house.tenant;
    if (document.getElementById('pdf-tenant-cpf')) document.getElementById('pdf-tenant-cpf').textContent = house.cpf || 'Não informado';
    document.getElementById('pdf-house-number').textContent = house.number;
    document.getElementById('pdf-house-address').textContent = house.address || 'Endereço não cadastrado';
    document.getElementById('pdf-house-cep').textContent = house.cep || 'CEP não cadastrado';
    document.getElementById('pdf-month-ref').textContent = monthStr;
    document.getElementById('pdf-due-date').textContent = formatDate(invoice.dueDate);
    document.getElementById('pdf-total-value').textContent = formatCurrency(invoice.total);
    document.getElementById('pdf-pix-qrcode').src = document.getElementById('pix-qrcode').src;
    document.getElementById('pdf-pix-code').textContent = pixCode;

    // Gerar Hash de Autenticação Digital
    const timestamp = new Date().getTime();
    const hashStr = (house.id + house.tenant + monthStr + timestamp).replace(/\s/g, '').toUpperCase();
    let hash = 0;
    for (let i = 0; i < hashStr.length; i++) {
        hash = ((hash << 5) - hash) + hashStr.charCodeAt(i);
        hash = hash & hash; 
    }
    const finalHash = Math.abs(hash).toString(16).toUpperCase().padStart(8, '0') + '-' + timestamp.toString(36).toUpperCase();
    document.getElementById('pdf-auth-hash').textContent = finalHash;
    const now = new Date();
    document.getElementById('pdf-gen-time').textContent = `${now.toLocaleDateString('pt-BR')} às ${now.toLocaleTimeString('pt-BR')}`;

    const itemsList = document.getElementById('pdf-items-list');
    itemsList.innerHTML = '';
    
    if (invoice.baseValue > 0 || (!invoice.isEnergyOnly && invoice.baseValue === 0)) {
        itemsList.innerHTML += `
            <tr>
                <td style="padding: 12px; border-bottom: 1px solid #f1f5f9; font-size: 14px;">Aluguel Mensal - Ref. ${monthStr}</td>
                <td style="padding: 12px; border-bottom: 1px solid #f1f5f9; text-align: right; font-size: 14px;">${formatCurrency(invoice.baseValue)}</td>
            </tr>
        `;
    }

    if (invoice.energy > 0) {
        const baseEnergy = invoice.energy - invoice.energyTax;
        if (baseEnergy > 0) {
            let energyDesc = "Consumo de Energia (Luz)";
            if (invoice.energyKwh > 0 && invoice.energyPrice > 0) {
                energyDesc += ` - ${invoice.energyKwh} kWh`;
            }
            itemsList.innerHTML += `<tr><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; font-size: 14px;">${energyDesc}</td><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; text-align: right; font-size: 14px;">${formatCurrency(baseEnergy)}</td></tr>`;
        }
        if (invoice.energyTax > 0) {
            itemsList.innerHTML += `<tr><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; font-size: 14px;">Taxas Equatorial (Luz)</td><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; text-align: right; font-size: 14px;">${formatCurrency(invoice.energyTax)}</td></tr>`;
        }
    } else {
        // Luz ainda não lançada — exibe linha indicando que está pendente
        itemsList.innerHTML += `<tr><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; font-size: 14px; color: #94a3b8;">Energia Elétrica (Luz)</td><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; text-align: right; font-size: 14px; color: #94a3b8; font-style: italic;">A lançar</td></tr>`;
    }
    if (invoice.penalty > 0) {
        itemsList.innerHTML += `<tr><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; font-size: 14px; color: #ef4444;">Multa por Atraso</td><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; text-align: right; font-size: 14px; color: #ef4444;">${formatCurrency(invoice.penalty)}</td></tr>`;
    }
    if (invoice.interest > 0) {
        itemsList.innerHTML += `<tr><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; font-size: 14px; color: #ef4444;">Juros Diários</td><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; text-align: right; font-size: 14px; color: #ef4444;">${formatCurrency(invoice.interest)}</td></tr>`;
    }
    if (invoice.internet > 0) {
        itemsList.innerHTML += `<tr><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; font-size: 14px;">Internet Social</td><td style="padding: 12px; border-bottom: 1px solid #f1f5f9; text-align: right; font-size: 14px;">${formatCurrency(invoice.internet)}</td></tr>`;
    }
}

function handleDownloadPDF() {
    const { house, invoice, pixCode, monthStr } = window.currentReportData;
    const template = document.getElementById('invoice-pdf-template');
    
    fillPdfTemplate(house, invoice, pixCode, monthStr);

    const element = template.cloneNode(true);
    element.style.display = 'block';
    element.style.position = 'static';

    const opt = {
        margin:       0,
        filename:     `Fatura_${house.number.replace(/\s+/g, '_')}_${monthStr.replace(/\//g, '-')}.pdf`,
        image:        { type: 'jpeg', quality: 0.98 },
        html2canvas:  { scale: 2, useCORS: true, letterRendering: true, scrollY: 0 },
        jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };

    html2pdf().set(opt).from(element).save().then(() => {
        alert('Fatura PDF gerada e baixada!');
    });
}

function handleDownloadPDFLuz() {
    const { house, invoice, monthStr } = window.currentReportData;
    if (invoice.energy <= 0) {
        alert('Este imóvel não possui valor de luz lançado neste mês.');
        return;
    }
    
    // Create custom invoice for energy only
    const invoiceLuz = {
        ...invoice,
        baseValue: 0,
        penalty: 0,
        interest: 0,
        internet: 0,
        total: invoice.energy,
        isEnergyOnly: true
    };
    
    const pixCodeLuz = generatePixPayload(invoiceLuz.total);
    
    const template = document.getElementById('invoice-pdf-template');
    fillPdfTemplate(house, invoiceLuz, pixCodeLuz, monthStr);

    const element = template.cloneNode(true);
    element.style.display = 'block';
    element.style.position = 'static';

    const opt = {
        margin:       0,
        filename:     `Fatura_Luz_${house.number.replace(/\s+/g, '_')}_${monthStr.replace(/\//g, '-')}.pdf`,
        image:        { type: 'jpeg', quality: 0.98 },
        html2canvas:  { scale: 2, useCORS: true, letterRendering: true, scrollY: 0 },
        jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };

    html2pdf().set(opt).from(element).save().then(() => {
        alert('Fatura PDF da Luz gerada e baixada!');
        // Restore template with original data just in case
        fillPdfTemplate(house, invoice, window.currentReportData.pixCode, monthStr);
    });
}

// ==========================
// GRÁFICOS (CHART.JS)
// ==========================
function renderChart() {
    const ctx = document.getElementById('revenueChart').getContext('2d');
    
    // Pegar ultimos 6 meses
    const labels = [];
    const dataPaid = [];
    
    const today = new Date();
    for (let i = 5; i >= 0; i--) {
        let d = new Date(today.getFullYear(), today.getMonth() - i, 1);
        let monthStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        labels.push(d.toLocaleDateString('pt-BR', { month: 'short' }));
        
        let sum = 0;
        houses.forEach(h => {
            if (h.payments) {
                const isPaid = h.payments.find(p => p.month === monthStr && p.status === 'Pago');
                if (isPaid) {
                    sum += isPaid.amountPaid;
                }
            }
        });
        dataPaid.push(sum);
    }

    if (chartInstance) {
        chartInstance.destroy();
    }

    chartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: 'Faturamento Recebido (R$)',
                data: dataPaid,
                backgroundColor: 'rgba(16, 185, 129, 0.8)', // Success green
                borderRadius: 6,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    beginAtZero: true,
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: '#94A3B8' }
                },
                x: {
                    grid: { display: false },
                    ticks: { color: '#94A3B8' }
                }
            },
            plugins: {
                legend: { display: false }
            }
        }
    });
}
// ==========================
// GESTÃO DE USUÁRIOS
// ==========================
function renderUserTable() {
    const tbody = document.getElementById('users-tbody');
    if (!tbody) return;
    
    tbody.innerHTML = '';
    systemUsers.forEach(user => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${user.name}</strong></td>
            <td>${user.username}</td>
            <td class="actions">
                <button class="btn-icon" onclick="editUser('${user.id}')" title="Editar / Mudar Senha"><i class='bx bx-edit'></i></button>
                ${user.id !== 'admin_root' ? 
                   `<button class="btn-icon delete" onclick="deleteUser('${user.id}')" title="Excluir"><i class='bx bx-trash'></i></button>` 
                   : ``}
            </td>
        `;
        tbody.appendChild(tr);
    });
}

window.openUserModal = function(id = '') {
    if (id) {
        const user = systemUsers.find(u => u.id === id);
        if (user) {
            document.getElementById('user-id').value = user.id;
            document.getElementById('user-name').value = user.name;
            document.getElementById('user-login').value = user.username;
            document.getElementById('user-password').value = user.password;
            document.getElementById('modal-user-title').textContent = "Editar Usuário";
        }
    } else {
        document.getElementById('form-user').reset();
        document.getElementById('user-id').value = '';
        document.getElementById('modal-user-title').textContent = "Novo Usuário";
    }
    document.getElementById('modal-user').classList.add('active');
};

document.getElementById('close-modal-user').addEventListener('click', () => {
    document.getElementById('modal-user').classList.remove('active');
});

document.getElementById('form-user').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('user-id').value;
    const userData = {
        name: document.getElementById('user-name').value,
        username: document.getElementById('user-login').value,
        password: document.getElementById('user-password').value
    };
    
    if (id) {
        // Editar usuário existente
        const idx = systemUsers.findIndex(u => u.id === id);
        if (idx !== -1) {
            systemUsers[idx] = { ...systemUsers[idx], ...userData };
            alert('Dados do usuário atualizados com sucesso!');
        }
    } else {
        // Novo Usuário
        userData.id = 'user_' + Date.now();
        systemUsers.push(userData);
        alert('Usuário cadastrado com sucesso!');
    }
    
    saveUsersToCloud();
    
    renderUserTable();
    document.getElementById('modal-user').classList.remove('active');
    document.getElementById('form-user').reset();
});

window.editUser = function(id) {
    openUserModal(id);
};

window.deleteUser = function(id) {
    if (confirm('Deseja realmente excluir este acesso?')) {
        systemUsers = systemUsers.filter(u => u.id !== id);
        saveUsersToCloud();
        renderUserTable();
    }
};


// ==========================
// PWA (CRIAR APP) & INSTALAÇÃO
// ==========================
let deferredInstallPrompt = null;

function initPWAAndInstallButton() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch((err) => {
            console.warn('Service Worker não registrado:', err);
        });
    }

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
    });

    const handleInstallClick = async () => {
        const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
        if (isStandalone) {
            showInstallInstructionsModal('installed');
            return;
        }

        if (deferredInstallPrompt) {
            deferredInstallPrompt.prompt();
            const { outcome } = await deferredInstallPrompt.userChoice;
            if (outcome === 'accepted') {
                deferredInstallPrompt = null;
            }
            return;
        }

        const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
        showInstallInstructionsModal(isIOS ? 'ios' : 'android');
    };

    const btnSidebar = document.getElementById('btn-install-app');
    if (btnSidebar) btnSidebar.addEventListener('click', handleInstallClick);

    const closeInstall = () => {
        const modal = document.getElementById('modal-install-app');
        if (modal) modal.classList.remove('active');
    };
    const btnCloseX = document.getElementById('close-modal-install-app');
    const btnCloseInfo = document.getElementById('btn-close-install-info');
    if (btnCloseX) btnCloseX.addEventListener('click', closeInstall);
    if (btnCloseInfo) btnCloseInfo.addEventListener('click', closeInstall);
}

function showInstallInstructionsModal(mode) {
    const modal = document.getElementById('modal-install-app');
    const container = document.getElementById('install-app-instructions');
    if (!modal || !container) return;

    if (mode === 'installed') {
        container.innerHTML = `
            <div style="text-align: center; padding: 10px 0;">
                <i class='bx bxs-check-circle' style="font-size: 48px; color: var(--success); margin-bottom: 10px;"></i>
                <p style="color: var(--text-main); font-weight: 600; margin-bottom: 6px;">O App já está instalado!</p>
                <p>Você já está usando o <strong>HRC Imóveis</strong> no modo aplicativo.</p>
            </div>
        `;
    } else if (mode === 'ios') {
        container.innerHTML = `
            <p style="margin-bottom: 12px; color: var(--text-main);">Para instalar o <strong>HRC Imóveis</strong> como aplicativo no seu iPhone/iPad:</p>
            <ol style="padding-left: 20px; display: flex; flex-direction: column; gap: 10px;">
                <li>Toque no ícone de <strong>Compartilhar</strong> <i class='bx bx-share' style="color: var(--primary);"></i> na barra inferior do Safari.</li>
                <li>Role para baixo e toque em <strong>"Adicionar à Tela de Início"</strong>.</li>
                <li>Toque em <strong>Adicionar</strong> no canto superior direito.</li>
            </ol>
        `;
    } else {
        container.innerHTML = `
            <p style="margin-bottom: 12px; color: var(--text-main);">Para instalar o <strong>HRC Imóveis</strong> como aplicativo no seu celular ou computador:</p>
            <ol style="padding-left: 20px; display: flex; flex-direction: column; gap: 10px;">
                <li>No celular (Chrome), toque nos <strong>3 pontinhos (⋮)</strong> no canto superior direito.</li>
                <li>Selecione <strong>"Instalar aplicativo"</strong> ou <strong>"Adicionar à tela inicial"</strong>.</li>
                <li>No computador (Chrome/Edge), clique no ícone de <strong>Instalar</strong> na barra de endereço.</li>
            </ol>
        `;
    }

    modal.classList.add('active');
}

// ==========================
// NOTIFICAÇÕES DE VENCIMENTO (PUSH + SOM + POP-UP)
// ==========================
function initDueNotifications() {
    const bellBtn = document.getElementById('btn-notifications');
    const closeBtn = document.getElementById('close-modal-due-today');
    const okBtn = document.getElementById('btn-ok-due-today');
    const enablePushBtn = document.getElementById('btn-enable-push');
    const testSoundBtn = document.getElementById('btn-test-notif-sound');

    if (bellBtn) {
        bellBtn.addEventListener('click', () => {
            const dueHouses = getHousesDueToday();
            openDueTodayModal(dueHouses, true);
        });
    }

    const closeDueModal = () => {
        const modal = document.getElementById('modal-due-today');
        if (modal) modal.classList.remove('active');
    };
    if (closeBtn) closeBtn.addEventListener('click', closeDueModal);
    if (okBtn) okBtn.addEventListener('click', closeDueModal);

    if (enablePushBtn) {
        enablePushBtn.addEventListener('click', async () => {
            playNotificationSound();
            if (!('Notification' in window)) {
                alert('Seu navegador não suporta notificações do sistema, mas o alerta pop-up e o som continuarão funcionando aqui no app.');
                return;
            }
            try {
                const permission = await Notification.requestPermission();
                updatePushPermissionUI();
                if (permission === 'granted') {
                    const dueHouses = getHousesDueToday();
                    if (dueHouses.length > 0) {
                        sendSystemPushNotification(dueHouses);
                    } else {
                        sendSystemPushNotification([], true);
                    }
                } else if (permission === 'denied') {
                    alert('As notificações estão bloqueadas nas configurações do navegador. Libere nas configurações do site para receber alertas Push no celular.');
                }
            } catch (err) {
                console.warn('Erro ao solicitar permissão de notificação:', err);
            }
        });
    }

    if (testSoundBtn) {
        testSoundBtn.addEventListener('click', () => {
            playNotificationSound();
            const dueHouses = getHousesDueToday();
            if ('Notification' in window && Notification.permission === 'granted') {
                sendSystemPushNotification(dueHouses, dueHouses.length === 0);
            }
        });
    }

    updatePushPermissionUI();

    // Verifica periodicamente a cada 30 minutos caso o app permaneça aberto
    setInterval(() => {
        checkDueTodayNotifications(false);
    }, 30 * 60 * 1000);
}

function updatePushPermissionUI() {
    const textEl = document.getElementById('notif-permission-text');
    const btnEl = document.getElementById('btn-enable-push');
    if (!textEl || !btnEl) return;

    if (!('Notification' in window)) {
        textEl.textContent = 'Alerta Pop-up + Som ativo';
        btnEl.style.display = 'none';
        return;
    }

    if (Notification.permission === 'granted') {
        textEl.innerHTML = '<i class="bx bxs-check-circle" style="color: var(--success);"></i> Notificações Push ativas';
        btnEl.style.display = 'none';
    } else if (Notification.permission === 'denied') {
        textEl.innerHTML = '<i class="bx bxs-x-circle" style="color: var(--danger);"></i> Push bloqueado no navegador';
        btnEl.style.display = 'inline-flex';
        btnEl.innerHTML = '<i class="bx bx-bell"></i> Tentar Ativar';
    } else {
        textEl.textContent = 'Ative para receber alerta na barra do celular';
        btnEl.style.display = 'inline-flex';
    }
}

function getHousesDueToday() {
    if (!Array.isArray(houses) || houses.length === 0) return [];
    const today = new Date();
    const todayDay = today.getDate();
    const currentMonth = getCurrentMonthStr();
    const lastDayOfMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();

    return houses
        .map(house => {
            const invoice = calculateInvoice(house, currentMonth);
            const effectiveDueDay = Math.min(parseInt(house.dueDay, 10) || 1, lastDayOfMonth);
            const isDueToday = effectiveDueDay === todayDay && invoice.status !== 'Pago';
            return isDueToday ? { house, invoice } : null;
        })
        .filter(Boolean)
        .sort((a, b) => extractHouseNum(a.house.number) - extractHouseNum(b.house.number));
}

function playNotificationSound() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;

        // Sequência de 3 tons suaves e audíveis de alerta
        const notes = [587.33, 783.99, 1046.50]; // Ré5, Sol5, Dó6
        notes.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, now + idx * 0.14);

            gain.gain.setValueAtTime(0.001, now + idx * 0.14);
            gain.gain.exponentialRampToValueAtTime(0.25, now + idx * 0.14 + 0.03);
            gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.35);

            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + idx * 0.14);
            osc.stop(now + idx * 0.14 + 0.36);
        });
    } catch (e) {
        // Ignora bloqueio de autoplay se ainda não houve interação do usuário
    }
}

async function sendSystemPushNotification(dueHouses, isTest = false) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    let title = 'HRC Imóveis - Vencimento Hoje!';
    let body = '';

    if (isTest && dueHouses.length === 0) {
        title = 'HRC Imóveis - Notificações Ativas';
        body = 'Você receberá alertas aqui sempre que um aluguel vencer no dia!';
    } else if (dueHouses.length === 1) {
        const item = dueHouses[0];
        body = `${item.house.number} (${item.house.tenant}) vence hoje: ${formatCurrency(item.invoice.total)}`;
    } else {
        const names = dueHouses.map(d => `${d.house.number} (${formatCurrency(d.invoice.total)})`).join(', ');
        body = `${dueHouses.length} aluguéis vencem hoje: ${names}`;
    }

    const options = {
        body,
        icon: '/hrc_logo_new.png',
        badge: '/badge_icon.png',
        vibrate: [200, 100, 200, 100, 200],
        tag: isTest ? 'hrc-test-notif' : `hrc-due-${getTodayString()}`,
        renotify: true,
        requireInteraction: true
    };

    try {
        if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.ready;
            if (reg && reg.showNotification) {
                await reg.showNotification(title, options);
                return;
            }
        }
        new Notification(title, options);
    } catch (err) {
        try {
            new Notification(title, options);
        } catch (e) {}
    }
}

function openDueTodayModal(dueHouses, manualOpen = false) {
    const modal = document.getElementById('modal-due-today');
    const listEl = document.getElementById('due-today-list');
    if (!modal || !listEl) return;

    updatePushPermissionUI();
    const todayNotes = typeof getTodayScheduledNotes === 'function' ? getTodayScheduledNotes() : [];

    if (dueHouses.length === 0 && todayNotes.length === 0) {
        listEl.innerHTML = `
            <div style="text-align: center; padding: 24px 12px; color: var(--text-muted);">
                <i class='bx bx-check-double' style="font-size: 40px; color: var(--success); margin-bottom: 8px; display: block;"></i>
                <p style="color: var(--text-main); font-weight: 600;">Nenhum aluguel ou lembrete para hoje!</p>
                <p style="font-size: 13px; margin-top: 4px;">Tudo em dia para a data de hoje (${formatDate(new Date())}).</p>
            </div>
        `;
    } else {
        const currentMonth = getCurrentMonthStr();
        let html = '';

        if (dueHouses.length > 0) {
            html += dueHouses.map(({ house, invoice }) => `
                <div class="due-today-item">
                    <div class="due-today-item-info">
                        <strong>${house.number} — ${house.tenant}</strong>
                        <small>Aluguel vence hoje • ${formatCurrency(invoice.total)}</small>
                    </div>
                    <div class="due-today-item-actions">
                        <button type="button" class="btn-icon" style="color: #25D366;" onclick="document.getElementById('modal-due-today').classList.remove('active'); openShareModal('${house.id}', '${currentMonth}');" title="Cobrar no WhatsApp">
                            <i class='bx bxl-whatsapp'></i>
                        </button>
                        <button type="button" class="btn-icon" style="color: var(--success);" onclick="document.getElementById('modal-due-today').classList.remove('active'); openPaymentModal('${house.id}', '${currentMonth}');" title="Registrar Pagamento">
                            <i class='bx bx-dollar-circle'></i>
                        </button>
                    </div>
                </div>
            `).join('');
        }

        if (todayNotes.length > 0) {
            html += todayNotes.map(note => `
                <div class="due-today-item" style="border-left-color: var(--primary);">
                    <div class="due-today-item-info">
                        <strong><i class='bx bx-note'></i> ${escapeHtml(note.title || 'Anotação da Agenda')}</strong>
                        <small style="color: var(--primary);">Agenda hoje às ${note.reminderTime || '--:--'}</small>
                    </div>
                    <div class="due-today-item-actions">
                        <button type="button" class="btn-icon" style="color: var(--primary);" onclick="document.getElementById('modal-due-today').classList.remove('active'); switchSection('notes');" title="Abrir Agenda & Notas">
                            <i class='bx bx-right-arrow-alt'></i>
                        </button>
                    </div>
                </div>
            `).join('');
        }

        listEl.innerHTML = html;
    }

    if (manualOpen || dueHouses.length > 0) {
        modal.classList.add('active');
    }
}

function checkDueTodayNotifications(forceAlert = false) {
    const dueHouses = getHousesDueToday();
    const todayNotes = typeof getTodayScheduledNotes === 'function' ? getTodayScheduledNotes() : [];
    const totalAlerts = dueHouses.length + todayNotes.length;
    const badge = document.getElementById('notif-badge');
    const bellBtn = document.getElementById('btn-notifications');

    if (badge) {
        if (totalAlerts > 0) {
            badge.textContent = totalAlerts;
            badge.style.display = 'flex';
            if (bellBtn) bellBtn.classList.add('has-alerts');
        } else {
            badge.style.display = 'none';
            if (bellBtn) bellBtn.classList.remove('has-alerts');
        }
    }

    if (dueHouses.length === 0) return;

    const todayStr = getTodayString();
    const lastNotified = localStorage.getItem('hrc_notified_due_date');

    if (forceAlert || lastNotified !== todayStr) {
        localStorage.setItem('hrc_notified_due_date', todayStr);
        playNotificationSound();
        sendSystemPushNotification(dueHouses);
        openDueTodayModal(dueHouses, false);
    }
}


// ==========================
// AGENDA & NOTAS (POST-ITS COLORIDOS)
// ==========================
let currentNotesFilter = 'all';

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function initNotesAndAgenda() {
    const btnNew = document.getElementById('btn-new-note');
    const closeBtn = document.getElementById('close-modal-note');
    const formNote = document.getElementById('form-note');
    const searchInput = document.getElementById('notes-search-input');
    const chipsContainer = document.getElementById('notes-filter-chips');
    const colorPicker = document.getElementById('note-color-picker');
    const clearReminderBtn = document.getElementById('btn-clear-note-reminder');
    const closeAlarmBtn = document.getElementById('close-modal-note-alarm');

    if (btnNew) {
        btnNew.addEventListener('click', () => openNoteModal());
    }
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            document.getElementById('modal-note').classList.remove('active');
        });
    }
    if (closeAlarmBtn) {
        closeAlarmBtn.addEventListener('click', () => {
            document.getElementById('modal-note-alarm').classList.remove('active');
        });
    }
    if (formNote) {
        formNote.addEventListener('submit', handleNoteSubmit);
    }
    if (searchInput) {
        searchInput.addEventListener('input', renderNotesGrid);
    }
    if (chipsContainer) {
        chipsContainer.querySelectorAll('.note-chip').forEach(chip => {
            chip.addEventListener('click', () => {
                chipsContainer.querySelectorAll('.note-chip').forEach(c => c.classList.remove('active'));
                chip.classList.add('active');
                currentNotesFilter = chip.dataset.filter || 'all';
                renderNotesGrid();
            });
        });
    }
    if (colorPicker) {
        colorPicker.querySelectorAll('.color-swatch').forEach(swatch => {
            swatch.addEventListener('click', () => {
                setSelectedNoteColor(swatch.dataset.color);
            });
        });
    }
    if (clearReminderBtn) {
        clearReminderBtn.addEventListener('click', () => {
            document.getElementById('note-reminder-date').value = '';
            document.getElementById('note-reminder-time').value = '';
        });
    }

    // Verifica lembretes da agenda a cada 15 segundos
    setInterval(checkNoteReminders, 15000);

    // Inicializa Canvas com suporte à S Pen / Caneta
    initPenCanvas();
}

// ==========================
// CANVAS S PEN / CANETA (POINTER EVENTS)
// ==========================
let penTool = 'pen'; // 'pen' | 'highlighter' | 'eraser'
let penInk = '#0F172A';
let penOnlyMode = false;
let penLastDetectedTime = 0;
let canvasHasDrawing = false;
let canvasHistory = [];

function initPenCanvas() {
    const canvas = document.getElementById('note-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const toolbar = document.getElementById('pen-toolbar');
    const colorsGroup = document.getElementById('pen-colors-group');
    const btnPenOnly = document.getElementById('btn-pen-only');
    const btnUndo = document.getElementById('btn-pen-undo');
    const btnClear = document.getElementById('btn-pen-clear');
    const btnExpand = document.getElementById('btn-expand-canvas');
    const editorWrap = document.getElementById('note-pen-editor');
    const btnModeText = document.getElementById('btn-mode-text');
    const btnModePen = document.getElementById('btn-mode-pen');

    if (btnModeText) btnModeText.addEventListener('click', () => setNoteInputMode('text'));
    if (btnModePen) btnModePen.addEventListener('click', () => setNoteInputMode('pen'));

    if (btnExpand && editorWrap) {
        btnExpand.addEventListener('click', () => {
            const willExpand = !editorWrap.classList.contains('is-expanded');
            toggleExpandPenCanvas(willExpand);
        });
    }

    if (toolbar) {
        toolbar.querySelectorAll('[data-tool]').forEach(btn => {
            btn.addEventListener('click', () => {
                toolbar.querySelectorAll('[data-tool]').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                penTool = btn.dataset.tool || 'pen';
            });
        });
    }

    if (colorsGroup) {
        colorsGroup.querySelectorAll('.pen-ink-dot').forEach(dot => {
            dot.addEventListener('click', () => {
                colorsGroup.querySelectorAll('.pen-ink-dot').forEach(d => d.classList.remove('active'));
                dot.classList.add('active');
                penInk = dot.dataset.ink || '#0F172A';
                if (penTool === 'eraser') {
                    penTool = 'pen';
                    toolbar?.querySelectorAll('[data-tool]').forEach(b => {
                        b.classList.toggle('active', b.dataset.tool === 'pen');
                    });
                }
            });
        });
    }

    if (btnPenOnly) {
        btnPenOnly.addEventListener('click', () => {
            penOnlyMode = !penOnlyMode;
            btnPenOnly.classList.toggle('active', penOnlyMode);
        });
    }

    if (btnUndo) {
        btnUndo.addEventListener('click', undoPenStroke);
    }

    if (btnClear) {
        btnClear.addEventListener('click', () => {
            saveCanvasSnapshot();
            clearPenCanvas();
        });
    }

    let isDrawing = false;
    let activePointerId = null;
    let lastX = 0;
    let lastY = 0;

    const getCoords = (e) => {
        const rect = canvas.getBoundingClientRect();
        return {
            x: (e.clientX - rect.left) * (canvas.width / rect.width),
            y: (e.clientY - rect.top) * (canvas.height / rect.height)
        };
    };

    const getStrokeWidth = (e, tool) => {
        const hasPressure = e.pointerType === 'pen' && typeof e.pressure === 'number' && e.pressure > 0;
        const pressure = hasPressure ? e.pressure : 0.5;
        if (tool === 'eraser') return 18 + pressure * 10;
        if (tool === 'highlighter') return 14 + pressure * 6;
        return 1.6 + pressure * 3.8;
    };

    canvas.addEventListener('pointerdown', (e) => {
        // Rejeição de palma: se Só Caneta ativo ou S Pen detectada recentemente, ignora toque com dedo/palma
        if (e.pointerType === 'pen') {
            penLastDetectedTime = Date.now();
        } else if (e.pointerType === 'touch') {
            if (penOnlyMode || (Date.now() - penLastDetectedTime < 1500)) {
                return;
            }
        }

        e.preventDefault();
        if (canvas.setPointerCapture) {
            try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        }

        saveCanvasSnapshot();
        isDrawing = true;
        activePointerId = e.pointerId;

        const pt = getCoords(e);
        lastX = pt.x;
        lastY = pt.y;

        // Esconde placeholder ao começar a escrever
        const ph = document.getElementById('canvas-placeholder');
        if (ph) ph.style.display = 'none';
        canvasHasDrawing = true;

        // Suporta botão/borracha traseira da S Pen
        const isHardwareEraser = e.button === 5 || e.buttons === 32;
        const effectiveTool = isHardwareEraser ? 'eraser' : penTool;

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (effectiveTool === 'eraser') {
            ctx.globalCompositeOperation = 'destination-out';
            ctx.strokeStyle = 'rgba(0,0,0,1)';
        } else if (effectiveTool === 'highlighter') {
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 0.35;
            ctx.strokeStyle = '#FACC15';
        } else {
            ctx.globalCompositeOperation = 'source-over';
            ctx.strokeStyle = penInk;
        }

        const w = getStrokeWidth(e, effectiveTool);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, w / 2, 0, Math.PI * 2);
        ctx.fillStyle = effectiveTool === 'eraser' ? 'rgba(0,0,0,1)' : (effectiveTool === 'highlighter' ? 'rgba(250,204,21,0.35)' : penInk);
        if (effectiveTool === 'eraser') ctx.globalCompositeOperation = 'destination-out';
        ctx.fill();
        ctx.restore();
    });

    canvas.addEventListener('pointermove', (e) => {
        if (!isDrawing || e.pointerId !== activePointerId) return;
        e.preventDefault();

        const isHardwareEraser = e.buttons === 32;
        const effectiveTool = isHardwareEraser ? 'eraser' : penTool;
        const events = (typeof e.getCoalescedEvents === 'function') ? e.getCoalescedEvents() : [e];
        const pts = events.length > 0 ? events : [e];

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (effectiveTool === 'eraser') {
            ctx.globalCompositeOperation = 'destination-out';
            ctx.strokeStyle = 'rgba(0,0,0,1)';
        } else if (effectiveTool === 'highlighter') {
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 0.35;
            ctx.strokeStyle = '#FACC15';
        } else {
            ctx.globalCompositeOperation = 'source-over';
            ctx.strokeStyle = penInk;
        }

        pts.forEach(pe => {
            const pt = getCoords(pe);
            ctx.lineWidth = getStrokeWidth(pe, effectiveTool);
            ctx.beginPath();
            ctx.moveTo(lastX, lastY);
            const midX = (lastX + pt.x) / 2;
            const midY = (lastY + pt.y) / 2;
            ctx.quadraticCurveTo(lastX, lastY, midX, midY);
            ctx.lineTo(pt.x, pt.y);
            ctx.stroke();
            lastX = pt.x;
            lastY = pt.y;
        });

        ctx.restore();
    });

    const stopDrawing = (e) => {
        if (isDrawing && e.pointerId === activePointerId) {
            isDrawing = false;
            activePointerId = null;
        }
    };
    canvas.addEventListener('pointerup', stopDrawing);
    canvas.addEventListener('pointercancel', stopDrawing);
}

function setNoteInputMode(mode) {
    const isPen = mode === 'pen';
    const textGroup = document.getElementById('note-text-group');
    const penGroup = document.getElementById('note-pen-group');
    const btnText = document.getElementById('btn-mode-text');
    const btnPen = document.getElementById('btn-mode-pen');

    if (textGroup) textGroup.style.display = isPen ? 'none' : 'block';
    if (penGroup) penGroup.style.display = isPen ? 'block' : 'none';
    if (btnText) btnText.classList.toggle('active', !isPen);
    if (btnPen) btnPen.classList.toggle('active', isPen);

    if (isPen) {
        requestAnimationFrame(() => {
            resizeCanvasKeepingContent();
        });
    }
}

function toggleExpandPenCanvas(expand) {
    const editorWrap = document.getElementById('note-pen-editor');
    const btnExpand = document.getElementById('btn-expand-canvas');
    if (!editorWrap) return;

    editorWrap.classList.toggle('is-expanded', expand);
    if (btnExpand) {
        btnExpand.innerHTML = expand
            ? `<i class='bx bx-exit-fullscreen'></i> <span>Concluir</span>`
            : `<i class='bx bx-fullscreen'></i> <span>Expandir</span>`;
    }

    // Aguarda o layout recalcular e ajusta a resolução do canvas preservando o desenho sem distorcer
    requestAnimationFrame(() => {
        resizeCanvasKeepingContent();
    });
}

function resizeCanvasKeepingContent() {
    const canvas = document.getElementById('note-canvas');
    const wrap = document.getElementById('note-canvas-wrap');
    if (!canvas || !wrap) return;

    const rect = wrap.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const newW = Math.round(rect.width * dpr);
    const newH = Math.round(rect.height * dpr);

    if (canvas.width === newW && canvas.height === newH) return;

    const oldData = canvasHasDrawing ? canvas.toDataURL('image/png') : null;
    const oldW = canvas.width;
    const oldH = canvas.height;

    canvas.width = newW;
    canvas.height = newH;

    if (oldData) {
        const ctx = canvas.getContext('2d');
        const img = new Image();
        img.onload = () => {
            // Desenha mantendo proporção original sem esticar
            const scale = Math.min(newW / oldW, newH / oldH);
            const drawW = oldW * scale;
            const drawH = oldH * scale;
            const offsetX = (newW - drawW) / 2;
            const offsetY = (newH - drawH) / 2;
            ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
        };
        img.src = oldData;
    }
}

function saveCanvasSnapshot() {
    const canvas = document.getElementById('note-canvas');
    if (!canvas) return;
    if (canvasHistory.length >= 20) canvasHistory.shift();
    canvasHistory.push({
        dataUrl: canvas.toDataURL('image/png'),
        hasDrawing: canvasHasDrawing
    });
}

function undoPenStroke() {
    const canvas = document.getElementById('note-canvas');
    if (!canvas || canvasHistory.length === 0) return;
    const prev = canvasHistory.pop();
    loadDrawingIntoCanvas(prev.dataUrl, prev.hasDrawing);
}

function clearPenCanvas() {
    const canvas = document.getElementById('note-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvasHasDrawing = false;
    const ph = document.getElementById('canvas-placeholder');
    if (ph) ph.style.display = 'flex';
}

function loadDrawingIntoCanvas(dataUrl, hasDrawingFlag = true) {
    const canvas = document.getElementById('note-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (!dataUrl || !hasDrawingFlag) {
        canvasHasDrawing = false;
        const ph = document.getElementById('canvas-placeholder');
        if (ph) ph.style.display = 'flex';
        return;
    }

    const img = new Image();
    img.onload = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvasHasDrawing = true;
        const ph = document.getElementById('canvas-placeholder');
        if (ph) ph.style.display = 'none';
    };
    img.src = dataUrl;
}

function setSelectedNoteColor(color) {
    const validColor = color || 'yellow';
    document.getElementById('note-color').value = validColor;
    const picker = document.getElementById('note-color-picker');
    if (picker) {
        picker.querySelectorAll('.color-swatch').forEach(sw => {
            sw.classList.toggle('active', sw.dataset.color === validColor);
        });
    }
    const canvasWrap = document.getElementById('note-canvas-wrap');
    if (canvasWrap) {
        canvasWrap.className = `note-canvas-wrap note-${validColor}`;
    }
}

function openNoteModal(id = null) {
    const modal = document.getElementById('modal-note');
    const titleEl = document.getElementById('modal-note-title');
    document.getElementById('form-note').reset();
    canvasHistory = [];
    clearPenCanvas();

    let existingDrawing = '';
    if (id) {
        const note = notes.find(n => n.id === id);
        if (!note) return;
        titleEl.innerHTML = `<i class='bx bx-edit' style="color: var(--primary);"></i> Editar Anotação`;
        document.getElementById('note-id').value = note.id;
        document.getElementById('note-title').value = note.title || '';
        document.getElementById('note-content').value = note.content || '';
        document.getElementById('note-reminder-date').value = note.reminderDate || '';
        document.getElementById('note-reminder-time').value = note.reminderTime || '';
        setSelectedNoteColor(note.color || 'yellow');
        existingDrawing = note.drawingData || '';
    } else {
        titleEl.innerHTML = `<i class='bx bx-note' style="color: var(--warning);"></i> Nova Anotação`;
        document.getElementById('note-id').value = '';
        setSelectedNoteColor('yellow');
    }

    modal.classList.add('active');
    const editorWrap = document.getElementById('note-pen-editor');
    const btnExpand = document.getElementById('btn-expand-canvas');
    if (editorWrap) editorWrap.classList.remove('is-expanded');
    if (btnExpand) btnExpand.innerHTML = `<i class='bx bx-fullscreen'></i> <span>Expandir</span>`;

    // Se a nota editada tem escrita à mão e não tem texto, abre direto no modo Caneta; caso contrário, abre no modo Teclado
    const initialMode = (existingDrawing && !document.getElementById('note-content').value.trim()) ? 'pen' : 'text';
    setNoteInputMode(initialMode);

    if (existingDrawing) {
        requestAnimationFrame(() => {
            resizeCanvasKeepingContent();
            loadDrawingIntoCanvas(existingDrawing, true);
        });
    }
}

function handleNoteSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('note-id').value;
    const title = document.getElementById('note-title').value.trim();
    const content = document.getElementById('note-content').value.trim();
    const canvas = document.getElementById('note-canvas');
    const drawingData = (canvas && canvasHasDrawing) ? canvas.toDataURL('image/png') : '';

    if (!content && !drawingData && !title) {
        alert('Escreva uma anotação com a caneta ou em texto antes de salvar.');
        return;
    }

    const reminderDate = document.getElementById('note-reminder-date').value;
    let reminderTime = document.getElementById('note-reminder-time').value;

    // Se informou data mas não informou hora, define padrão 09:00
    if (reminderDate && !reminderTime) {
        reminderTime = '09:00';
    }

    const noteData = {
        title,
        content,
        drawingData,
        color: document.getElementById('note-color').value || 'yellow',
        reminderDate: reminderDate || '',
        reminderTime: reminderDate ? reminderTime : '',
        updatedAt: Date.now()
    };

    if (id) {
        const idx = notes.findIndex(n => n.id === id);
        if (idx !== -1) {
            const old = notes[idx];
            const scheduleChanged = old.reminderDate !== noteData.reminderDate || old.reminderTime !== noteData.reminderTime;
            notes[idx] = {
                ...old,
                ...noteData,
                notified: scheduleChanged ? false : Boolean(old.notified)
            };
        }
    } else {
        notes.push({
            id: 'note_' + Date.now(),
            done: false,
            notified: false,
            createdAt: Date.now(),
            ...noteData
        });
    }

    document.getElementById('modal-note').classList.remove('active');
    saveNotesToCloud();
    renderNotesGrid();
    checkNoteReminders();
    checkDueTodayNotifications(false);
}

function toggleNoteDone(id) {
    const idx = notes.findIndex(n => n.id === id);
    if (idx === -1) return;
    notes[idx].done = !notes[idx].done;
    saveNotesToCloud();
    renderNotesGrid();
    checkDueTodayNotifications(false);
}

function deleteNote(id) {
    if (confirm('Deseja excluir esta anotação?')) {
        notes = notes.filter(n => n.id !== id);
        saveNotesToCloud();
        renderNotesGrid();
        checkDueTodayNotifications(false);
    }
}

function getTodayScheduledNotes() {
    const todayStr = getTodayString();
    return notes.filter(n => !n.done && n.reminderDate === todayStr);
}

function formatReminderLabel(dateStr, timeStr) {
    if (!dateStr) return '';
    const [y, m, d] = dateStr.split('-');
    return `${d}/${m}/${y}${timeStr ? ` às ${timeStr}` : ''}`;
}

function renderNotesGrid() {
    const grid = document.getElementById('notes-grid');
    if (!grid) return;

    const search = (document.getElementById('notes-search-input')?.value || '').toLowerCase().trim();
    const todayStr = getTodayString();
    const now = new Date();

    const filtered = notes
        .filter(n => {
            if (search) {
                const hay = `${n.title || ''} ${n.content || ''}`.toLowerCase();
                if (!hay.includes(search)) return false;
            }
            if (currentNotesFilter === 'scheduled') return Boolean(n.reminderDate) && !n.done;
            if (currentNotesFilter === 'today') return n.reminderDate === todayStr && !n.done;
            if (currentNotesFilter === 'done') return Boolean(n.done);
            return true;
        })
        .sort((a, b) => {
            // Não concluídas antes das concluídas
            if (Boolean(a.done) !== Boolean(b.done)) return a.done ? 1 : -1;
            // Com agendamento antes das sem agendamento
            if (Boolean(a.reminderDate) !== Boolean(b.reminderDate)) return a.reminderDate ? -1 : 1;
            if (a.reminderDate && b.reminderDate) {
                const dtA = `${a.reminderDate} ${a.reminderTime || '00:00'}`;
                const dtB = `${b.reminderDate} ${b.reminderTime || '00:00'}`;
                return dtA.localeCompare(dtB);
            }
            return (b.createdAt || 0) - (a.createdAt || 0);
        });

    if (filtered.length === 0) {
        grid.innerHTML = `
            <div style="grid-column: 1 / -1; text-align: center; padding: 40px 20px; color: var(--text-muted); border: 1px dashed var(--border); border-radius: 12px;">
                <i class='bx bx-note' style="font-size: 42px; margin-bottom: 10px; display: block; color: var(--primary);"></i>
                <p style="font-size: 15px; color: var(--text-main); font-weight: 600;">Nenhuma anotação encontrada</p>
                <p style="font-size: 13px; margin-top: 4px;">Clique em <strong>"+ Nova Nota"</strong> para criar uma folha colorida ou agendar um lembrete.</p>
            </div>
        `;
        return;
    }

    grid.innerHTML = filtered.map(note => {
        const colorClass = `note-${note.color || 'yellow'}`;
        let scheduleBadge = '';
        if (note.reminderDate) {
            const targetDt = new Date(`${note.reminderDate}T${note.reminderTime || '09:00'}:00`);
            const isOverdue = !note.done && targetDt < now;
            const isToday = !note.done && note.reminderDate === todayStr && !isOverdue;
            const statusClass = isOverdue ? 'is-overdue' : (isToday ? 'is-today' : '');
            scheduleBadge = `
                <span class="note-schedule-badge ${statusClass}">
                    <i class='bx bx-alarm'></i> ${formatReminderLabel(note.reminderDate, note.reminderTime)}
                </span>
            `;
        }

        return `
            <div class="sticky-note ${colorClass} ${note.done ? 'is-done' : ''}">
                <div>
                    <div class="sticky-note-header">
                        <h3 class="sticky-note-title">${escapeHtml(note.title || 'Anotação')}</h3>
                    </div>
                    ${note.drawingData ? `<img src="${note.drawingData}" alt="Escrita à mão" class="sticky-note-drawing">` : ''}
                    ${note.content ? `<div class="sticky-note-text">${escapeHtml(note.content)}</div>` : ''}
                </div>
                <div class="sticky-note-footer">
                    ${scheduleBadge}
                    <div class="sticky-note-actions">
                        <button type="button" class="note-action-btn ${note.done ? 'done-active' : ''}" onclick="toggleNoteDone('${note.id}')" title="${note.done ? 'Reabrir' : 'Marcar como concluída'}">
                            <i class='bx bx-check'></i>
                        </button>
                        <button type="button" class="note-action-btn" onclick="openNoteModal('${note.id}')" title="Editar">
                            <i class='bx bx-edit'></i>
                        </button>
                        <button type="button" class="note-action-btn delete-btn" onclick="deleteNote('${note.id}')" title="Excluir">
                            <i class='bx bx-trash'></i>
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function checkNoteReminders() {
    if (!Array.isArray(notes) || notes.length === 0) return;
    const now = new Date();
    let changed = false;
    let triggeredNotes = [];

    notes.forEach(note => {
        if (note.done || note.notified || !note.reminderDate) return;
        const targetDt = new Date(`${note.reminderDate}T${note.reminderTime || '09:00'}:00`);
        if (now >= targetDt) {
            note.notified = true;
            changed = true;
            triggeredNotes.push(note);
        }
    });

    if (changed) {
        saveNotesToCloud();
        renderNotesGrid();
    }

    if (triggeredNotes.length > 0) {
        playNotificationSound();
        triggeredNotes.forEach(note => {
            sendNotePushNotification(note);
        });
        showNoteAlarmModal(triggeredNotes[0]);
    }
}

async function sendNotePushNotification(note) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    const title = `HRC Imóveis • ${note.title || 'Lembrete da Agenda'}`;
    const options = {
        body: note.content || formatReminderLabel(note.reminderDate, note.reminderTime),
        icon: '/hrc_logo_new.png',
        badge: '/badge_icon.png',
        vibrate: [250, 100, 250, 100, 250],
        tag: `hrc-note-${note.id}`,
        renotify: true,
        requireInteraction: true
    };

    try {
        if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.ready;
            if (reg && reg.showNotification) {
                await reg.showNotification(title, options);
                return;
            }
        }
        new Notification(title, options);
    } catch (err) {
        try {
            new Notification(title, options);
        } catch (e) {}
    }
}

function showNoteAlarmModal(note) {
    const modal = document.getElementById('modal-note-alarm');
    const body = document.getElementById('note-alarm-body');
    if (!modal || !body) return;

    body.innerHTML = `
        <div class="note-alarm-preview note-${note.color || 'yellow'}">
            <div style="font-size: 12px; font-weight: 700; margin-bottom: 6px; display: flex; align-items: center; gap: 5px;">
                <i class='bx bx-alarm'></i> ${formatReminderLabel(note.reminderDate, note.reminderTime)}
            </div>
            <h3 style="margin: 0 0 8px 0; font-size: 17px; color: #0F172A;">${escapeHtml(note.title || 'Lembrete da Agenda')}</h3>
            ${note.drawingData ? `<img src="${note.drawingData}" alt="Escrita à mão" class="sticky-note-drawing">` : ''}
            ${note.content ? `<p style="margin: 0; font-size: 14px; white-space: pre-wrap; color: #1E293B;">${escapeHtml(note.content)}</p>` : ''}
        </div>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
            <button type="button" class="btn" onclick="snoozeNoteAlarm('${note.id}')" style="background: var(--bg-main); border: 1px solid var(--border); color: var(--text-main); justify-content: center;">
                <i class='bx bx-time-five'></i> Adiar 10 min
            </button>
            <button type="button" class="btn" onclick="completeNoteFromAlarm('${note.id}')" style="background: var(--success); color: #fff; justify-content: center;">
                <i class='bx bx-check'></i> Concluir
            </button>
        </div>
    `;

    modal.classList.add('active');
}

function snoozeNoteAlarm(id) {
    const idx = notes.findIndex(n => n.id === id);
    if (idx === -1) return;
    const future = new Date(Date.now() + 10 * 60 * 1000);
    notes[idx].reminderDate = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, '0')}-${String(future.getDate()).padStart(2, '0')}`;
    notes[idx].reminderTime = `${String(future.getHours()).padStart(2, '0')}:${String(future.getMinutes()).padStart(2, '0')}`;
    notes[idx].notified = false;
    saveNotesToCloud();
    renderNotesGrid();
    document.getElementById('modal-note-alarm').classList.remove('active');
}

function completeNoteFromAlarm(id) {
    const idx = notes.findIndex(n => n.id === id);
    if (idx !== -1) {
        notes[idx].done = true;
        saveNotesToCloud();
        renderNotesGrid();
        checkDueTodayNotifications(false);
    }
    document.getElementById('modal-note-alarm').classList.remove('active');
}
