import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { GoogleGenAI } from "@google/genai";
import { jsPDF } from "jspdf";
import {
  Shield,
  AlertTriangle,
  Lock,
  Users,
  BarChart3,
  Wine,
  Settings,
  LogOut,
  CheckCircle,
  XCircle,
  FileText,
  Search,
  Database,
  RefreshCw,
  Cpu,
  Save,
  Eye,
  EyeOff,
  ClipboardList,
  Mail,
  Wifi,
  Download
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  Legend,
  ResponsiveContainer
} from 'recharts';

// --- TYPES ---

type Role = 'staff' | 'manager' | 'owner';
type ViewState = 'login' | 'dashboard' | 'settings';

interface User {
  id: number;
  username: string;
  role: Role;
}

// "Inventory" table row
interface InventoryItem {
  id: number;
  bottle_name: string;
  quantity: number;
  // Metadata for UI (would be in joined tables in real DB, stored here for simulation)
  category: 'beer' | 'wine' | 'spirits' | 'cocktail';
  price: number;
}

interface CartItem extends InventoryItem {
  cartQty: number;
}

// "Transactions" table row
interface Transaction {
  id: number;
  user_id: number;
  inventory_id: number;
  quantity: number;
  created_at: string;
}

// "Audit_Logs" table row
interface AuditLog {
  id: number;
  actor_id: number;
  action: string;
  payload: string; // JSON string
  created_at: string;
  severity: 'info' | 'warning' | 'critical'; // Helper for UI
}

interface ShiftRecord {
  id: string;
  date: string;
  startStock: Record<number, number>; // inventory_id -> quantity
  endStock: Record<number, number>;
  transactions: Transaction[];
  discrepancies: { inventoryId: number; expected: number; actual: number; diff: number }[];
  status: 'open' | 'closed';
  aiAnalysis?: string;
}

interface SystemConfig {
  smtpUser: string;
  smtpPass: string;
  smtpTo: string;
  smtpName: string;
}

// --- IPC CONTRACT (SAFE_API) ---
interface SafeAPI {
  login: (role: Role) => Promise<User>;
  getInventory: () => Promise<InventoryItem[]>;
  updateStock: (inventoryId: number, newQty: number) => Promise<void>;
  processSale: (user: User, items: CartItem[]) => Promise<boolean>;
  getTransactions: () => Promise<Transaction[]>;
  getActiveShift: () => Promise<ShiftRecord | null>;
  startShift: (user: User) => Promise<ShiftRecord>;
  endShift: (user: User, endCounts: Record<number, number>) => Promise<ShiftRecord>;
  updateAiAnalysis: (shiftId: string, analysis: string) => Promise<void>;
  getConfig: () => Promise<SystemConfig>;
  saveConfig: (user: User, config: SystemConfig) => Promise<void>;
  validateSmtpConfig: (config: SystemConfig) => Promise<boolean>;
  getAuditLogs: () => Promise<AuditLog[]>;
}

declare global {
  interface Window {
    SAFE_API: SafeAPI;
  }
}

// --- MOCK ELECTRON BRIDGE (SQLITE SIMULATION) ---
// Simulates the better-sqlite3 architecture defined in Step 2.

const INITIAL_INVENTORY: InventoryItem[] = [
  { id: 1, bottle_name: 'Premium Vodka', category: 'spirits', price: 12.00, quantity: 24 },
  { id: 2, bottle_name: 'House Gin', category: 'spirits', price: 10.00, quantity: 18 },
  { id: 3, bottle_name: 'Craft IPA', category: 'beer', price: 8.00, quantity: 48 },
  { id: 4, bottle_name: 'Cabernet Sauvignon', category: 'wine', price: 14.00, quantity: 12 },
  { id: 5, bottle_name: 'Whiskey Sour', category: 'cocktail', price: 15.00, quantity: 50 },
];

class MockSqliteBridge implements SafeAPI {
  // Simulating SQL Tables
  private TABLES = {
    USERS: 'safe_bar_users_table',
    INVENTORY: 'safe_bar_inventory_table',
    TRANSACTIONS: 'safe_bar_transactions_table',
    AUDIT_LOGS: 'safe_bar_audit_logs_table',
    SHIFTS: 'safe_bar_shifts_table', // Keeping for state management, though derived in pure SQL
    CONFIG: 'safe_bar_config_secure'
  };

  constructor() {
    this.initDatabase();
  }

  // 4. Database Bootstrap Simulation
  private initDatabase() {
    if (!localStorage.getItem(this.TABLES.INVENTORY)) {
      this.writeTable(this.TABLES.INVENTORY, INITIAL_INVENTORY);
    }
    if (!localStorage.getItem(this.TABLES.AUDIT_LOGS)) {
      this.writeTable(this.TABLES.AUDIT_LOGS, []);
    }
    if (!localStorage.getItem(this.TABLES.TRANSACTIONS)) {
      this.writeTable(this.TABLES.TRANSACTIONS, []);
    }
    this.logSystemAction('SYSTEM_INIT', 'Database initialized via MockSqliteBridge');
  }

  private readTable<T>(tableName: string): T[] {
    try {
      return JSON.parse(localStorage.getItem(tableName) || '[]');
    } catch { return []; }
  }

  private writeTable(tableName: string, data: any[]) {
    localStorage.setItem(tableName, JSON.stringify(data));
  }

  // 7. Audit Logging (Immutable Append-Only)
  private logAudit(actorId: number, action: string, payload: any, severity: AuditLog['severity'] = 'info') {
    const logs = this.readTable<AuditLog>(this.TABLES.AUDIT_LOGS);
    const newLog: AuditLog = {
      id: Date.now(),
      actor_id: actorId,
      action: action,
      payload: JSON.stringify(payload),
      created_at: new Date().toISOString(),
      severity
    };
    // Append only
    this.writeTable(this.TABLES.AUDIT_LOGS, [newLog, ...logs]);
  }

  private logSystemAction(action: string, details: string) {
    this.logAudit(0, action, { details }, 'info'); // 0 = System
  }

  // --- API Methods ---

  async login(role: Role): Promise<User> {
    // Simulating users table query
    const user: User = { 
      id: role === 'owner' ? 1 : role === 'manager' ? 2 : 3,
      username: role === 'staff' ? 'Alex' : role === 'manager' ? 'Jordan' : 'Owner',
      role 
    };
    this.logAudit(user.id, 'LOGIN', { role: user.role });
    return user;
  }

  async getInventory(): Promise<InventoryItem[]> {
    return this.readTable<InventoryItem>(this.TABLES.INVENTORY);
  }

  async updateStock(inventoryId: number, newQty: number): Promise<void> {
    const inventory = this.readTable<InventoryItem>(this.TABLES.INVENTORY);
    const itemIndex = inventory.findIndex(i => i.id === inventoryId);
    if (itemIndex > -1) {
      const oldQty = inventory[itemIndex].quantity;
      inventory[itemIndex].quantity = newQty;
      this.writeTable(this.TABLES.INVENTORY, inventory);
      this.logAudit(0, 'STOCK_UPDATE', { id: inventoryId, old: oldQty, new: newQty }, 'warning');
    }
  }

  // 8. Secure Sale Transaction (Atomic Simulation)
  async processSale(user: User, items: CartItem[]): Promise<boolean> {
    const inventory = this.readTable<InventoryItem>(this.TABLES.INVENTORY);
    const transactions = this.readTable<Transaction>(this.TABLES.TRANSACTIONS);
    const shifts = this.readTable<ShiftRecord>(this.TABLES.SHIFTS);
    const activeShift = shifts.find(s => s.status === 'open');

    // BEGIN TRANSACTION SIMULATION
    try {
      // 1. Check Stock (Lock Phase)
      for (const cartItem of items) {
        const dbItem = inventory.find(i => i.id === cartItem.id);
        if (!dbItem || dbItem.quantity < cartItem.cartQty) {
          throw new Error(`Insufficient stock for ${cartItem.bottle_name}`);
        }
      }

      // 2. Execute Updates
      for (const cartItem of items) {
        // Update Inventory
        const dbItem = inventory.find(i => i.id === cartItem.id)!;
        dbItem.quantity -= cartItem.cartQty;

        // Insert Transaction
        const newTx: Transaction = {
          id: Date.now() + Math.random(),
          user_id: user.id,
          inventory_id: cartItem.id,
          quantity: cartItem.cartQty,
          created_at: new Date().toISOString()
        };
        transactions.push(newTx);
        
        // Link to Shift (if active)
        if (activeShift) {
          activeShift.transactions.push(newTx);
        }
      }

      // Commit
      this.writeTable(this.TABLES.INVENTORY, inventory);
      this.writeTable(this.TABLES.TRANSACTIONS, transactions);
      if (activeShift) this.writeTable(this.TABLES.SHIFTS, shifts);

      this.logAudit(user.id, 'SALE_RECORDED', { items: items.length, totalItems: items.reduce((a,b) => a + b.cartQty, 0) });
      return true;

    } catch (e: any) {
      // ROLLBACK (Implicit: we didn't write tables yet)
      this.logAudit(user.id, 'SALE_FAILED', { error: e.message }, 'warning');
      throw e;
    }
  }

  async getTransactions(): Promise<Transaction[]> {
    return this.readTable<Transaction>(this.TABLES.TRANSACTIONS);
  }

  async getActiveShift(): Promise<ShiftRecord | null> {
    const shifts = this.readTable<ShiftRecord>(this.TABLES.SHIFTS);
    return shifts.find(s => s.status === 'open') || null;
  }

  async startShift(user: User): Promise<ShiftRecord> {
    const active = await this.getActiveShift();
    if (active) throw new Error("Shift already active");

    const inventory = await this.getInventory();
    const startStock = inventory.reduce((acc, item) => ({ ...acc, [item.id]: item.quantity }), {});

    const newShift: ShiftRecord = {
      id: Date.now().toString(),
      date: new Date().toISOString(),
      startStock,
      endStock: {},
      transactions: [],
      discrepancies: [],
      status: 'open'
    };

    const shifts = this.readTable<ShiftRecord>(this.TABLES.SHIFTS);
    this.writeTable(this.TABLES.SHIFTS, [newShift, ...shifts]);
    this.logAudit(user.id, 'SHIFT_STARTED', { shiftId: newShift.id });
    return newShift;
  }

  async endShift(user: User, endCounts: Record<number, number>): Promise<ShiftRecord> {
    const shifts = this.readTable<ShiftRecord>(this.TABLES.SHIFTS);
    const index = shifts.findIndex(s => s.status === 'open');
    if (index === -1) throw new Error("No active shift");

    const shift = shifts[index];
    const inventory = await this.getInventory();

    const discrepancies = inventory.map(item => {
      const start = shift.startStock[item.id] || 0;
      const sold = shift.transactions
        .filter(t => t.inventory_id === item.id)
        .reduce((sum, t) => sum + t.quantity, 0);
      
      const expected = start - sold;
      const actual = endCounts[item.id] !== undefined ? endCounts[item.id] : item.quantity;
      
      return {
        inventoryId: item.id,
        expected,
        actual,
        diff: actual - expected
      };
    }).filter(d => d.diff !== 0);

    shift.endStock = endCounts;
    shift.discrepancies = discrepancies;
    shift.status = 'closed';
    shifts[index] = shift;
    
    // Update Master Inventory based on Physical Count (Source of Truth)
    const updatedInventory = inventory.map(item => ({
      ...item,
      quantity: endCounts[item.id] !== undefined ? endCounts[item.id] : item.quantity
    }));
    
    this.writeTable(this.TABLES.SHIFTS, shifts);
    this.writeTable(this.TABLES.INVENTORY, updatedInventory);

    const severity = discrepancies.length > 0 ? 'warning' : 'info';
    this.logAudit(user.id, 'SHIFT_CLOSED', { shiftId: shift.id, discrepancyCount: discrepancies.length }, severity);
    return shift;
  }

  async updateAiAnalysis(shiftId: string, analysis: string): Promise<void> {
    const shifts = this.readTable<ShiftRecord>(this.TABLES.SHIFTS);
    const index = shifts.findIndex(s => s.id === shiftId);
    if (index !== -1) {
      shifts[index].aiAnalysis = analysis;
      this.writeTable(this.TABLES.SHIFTS, shifts);
    }
  }

  async getConfig(): Promise<SystemConfig> {
    return this.readTable<SystemConfig>(this.TABLES.CONFIG)[0] || {
      smtpUser: '', smtpPass: '', smtpTo: '', smtpName: 'SAFE Bar System'
    };
  }

  async saveConfig(user: User, config: SystemConfig): Promise<void> {
    this.writeTable(this.TABLES.CONFIG, [config]);
    this.logAudit(user.id, 'CONFIG_UPDATED', { updatedBy: user.username }, 'warning');
  }

  async validateSmtpConfig(config: SystemConfig): Promise<boolean> {
    await new Promise(resolve => setTimeout(resolve, 800));
    if (!config.smtpUser.includes('@')) throw new Error('Invalid email');
    return true;
  }

  async getAuditLogs(): Promise<AuditLog[]> {
    return this.readTable<AuditLog>(this.TABLES.AUDIT_LOGS);
  }
}

// --- BRIDGE INITIALIZATION ---
if (!window.SAFE_API) {
  console.log("%c[MOCK] SQLite Bridge Active", "color: #10b981; font-weight: bold;");
  window.SAFE_API = new MockSqliteBridge();
}

// --- PDF GENERATOR (Renderer Side) ---
const generatePDFReport = (shift: ShiftRecord, inventory: InventoryItem[]) => {
  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();
  
  doc.setFillColor(30, 41, 59); 
  doc.rect(0, 0, pageWidth, 40, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(24);
  doc.text("SAFE Bar & Lounge", 20, 20);
  doc.setFontSize(12);
  doc.setTextColor(148, 163, 184); 
  doc.text("Official Shift Audit Report", 20, 30);
  
  doc.setTextColor(0, 0, 0);
  doc.setFontSize(14);
  doc.text(`Shift ID: ${shift.id.slice(-8)}`, 20, 55);
  doc.text(`Date: ${new Date(shift.date).toLocaleString()}`, 20, 65);
  doc.text(`Status: ${shift.status.toUpperCase()}`, 20, 75);
  
  doc.setDrawColor(200, 200, 200);
  doc.line(20, 85, pageWidth - 20, 85);
  doc.setFontSize(16);
  doc.text("Sales Transactions", 20, 95);
  
  // Calculate revenue from transactions
  let totalRevenue = 0;
  shift.transactions.forEach(t => {
     const item = inventory.find(i => i.id === t.inventory_id);
     if(item) totalRevenue += item.price * t.quantity;
  });

  doc.setFontSize(12);
  doc.text(`Total Transactions: ${shift.transactions.length}`, 20, 105);
  doc.text(`Total Revenue: $${totalRevenue.toFixed(2)}`, 20, 115);
  
  doc.line(20, 125, pageWidth - 20, 125);
  doc.setFontSize(16);
  doc.text("Inventory Discrepancies", 20, 135);
  
  let y = 145;
  if (shift.discrepancies.length === 0) {
    doc.setFontSize(12);
    doc.setTextColor(16, 185, 129); 
    doc.text("No discrepancies detected.", 20, y);
  } else {
    doc.setFontSize(10);
    doc.setTextColor(0, 0, 0);
    doc.setFillColor(241, 245, 249);
    doc.rect(20, y, pageWidth - 40, 10, 'F');
    doc.font = "helvetica";
    doc.setFont(undefined, 'bold');
    doc.text("Product", 25, y + 7);
    doc.text("Expected", 80, y + 7);
    doc.text("Actual", 110, y + 7);
    doc.text("Diff", 140, y + 7);
    doc.setFont(undefined, 'normal');
    
    y += 15;
    shift.discrepancies.forEach((d) => {
      const p = inventory.find(i => i.id === d.inventoryId);
      const name = p ? p.bottle_name : 'Unknown';
      doc.text(name, 25, y);
      doc.text(d.expected.toString(), 80, y);
      doc.text(d.actual.toString(), 110, y);
      if (d.diff > 0) doc.setTextColor(239, 68, 68); 
      else doc.setTextColor(245, 158, 11); 
      doc.text((d.diff > 0 ? '+' : '') + d.diff.toString(), 140, y);
      doc.setTextColor(0, 0, 0);
      y += 8;
    });
  }
  doc.save(`Shift_Report_${shift.id.slice(-6)}.pdf`);
};

// --- COMPONENTS ---

const Button = ({ children, onClick, variant = 'primary', className = '', disabled = false }: any) => {
  const baseStyle = "px-4 py-2 rounded-md font-medium transition-all duration-200 flex items-center justify-center gap-2";
  const variants = {
    primary: "bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50 disabled:cursor-not-allowed",
    secondary: "bg-slate-700 hover:bg-slate-600 text-slate-200 disabled:opacity-50",
    danger: "bg-red-600 hover:bg-red-700 text-white disabled:opacity-50",
    success: "bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50",
    outline: "border border-slate-600 text-slate-300 hover:bg-slate-800"
  };
  return (
    <button onClick={onClick} className={`${baseStyle} ${variants[variant as keyof typeof variants]} ${className}`} disabled={disabled}>
      {children}
    </button>
  );
};

const Card = ({ children, title, className = '' }: any) => (
  <div className={`bg-slate-800 border border-slate-700 rounded-lg p-6 shadow-xl ${className}`}>
    {title && <h3 className="text-lg font-semibold text-slate-100 mb-4 border-b border-slate-700 pb-2">{title}</h3>}
    {children}
  </div>
);

const Input = ({ label, type = "text", value, onChange, placeholder, className = "", rightElement }: any) => (
  <div className={`flex flex-col gap-1 ${className}`}>
    {label && <label className="text-xs uppercase tracking-wider text-slate-400 font-semibold">{label}</label>}
    <div className="relative">
      <input
        type={type}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-slate-200 focus:outline-none focus:border-amber-500 transition-colors"
      />
      {rightElement && (
        <div className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer">
          {rightElement}
        </div>
      )}
    </div>
  </div>
);

// --- MAIN APP ---

const App = () => {
  const [user, setUser] = useState<User | null>(null);
  const [view, setView] = useState<ViewState>('login');
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [shift, setShift] = useState<ShiftRecord | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loadingAI, setLoadingAI] = useState(false);
  const [smtpConfig, setSmtpConfig] = useState<SystemConfig>({
    smtpUser: '', smtpPass: '', smtpTo: '', smtpName: 'SAFE Bar System'
  });

  const loadData = async () => {
    try {
      const [inv, txs, sh, cfg, logs] = await Promise.all([
        window.SAFE_API.getInventory(),
        window.SAFE_API.getTransactions(),
        window.SAFE_API.getActiveShift(),
        window.SAFE_API.getConfig(),
        window.SAFE_API.getAuditLogs()
      ]);
      setInventory(inv);
      setTransactions(txs);
      setShift(sh);
      setSmtpConfig(cfg);
      setAuditLogs(logs.sort((a,b) => b.id - a.id)); // Newest first
    } catch (err) {
      console.error("Failed to load data", err);
    }
  };

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 5000);
    return () => clearInterval(interval);
  }, []);

  const handleLogin = async (role: Role) => {
    try {
      const u = await window.SAFE_API.login(role);
      setUser(u);
      setView('dashboard');
      loadData();
    } catch (e) { console.error(e); }
  };

  const handleLogout = () => {
    setUser(null);
    setView('login');
    setCart([]);
  };

  const addToCart = (item: InventoryItem) => {
    setCart(prev => {
      const existing = prev.find(i => i.id === item.id);
      if (existing) {
        return prev.map(i => i.id === item.id ? { ...i, cartQty: i.cartQty + 1 } : i);
      }
      return [...prev, { ...item, cartQty: 1 }];
    });
  };

  const removeFromCart = (itemId: number) => {
    setCart(prev => prev.filter(i => i.id !== itemId));
  };

  const processSale = async () => {
    if (cart.length === 0 || !user) return;
    try {
      await window.SAFE_API.processSale(user, cart);
      setCart([]);
      loadData();
      alert("Sale processed successfully");
    } catch (e: any) {
      alert(`Sale failed: ${e.message}`);
    }
  };

  const startShift = async () => {
    if (!user) return;
    try {
      await window.SAFE_API.startShift(user);
      loadData();
    } catch (e: any) { alert(e.message); }
  };

  const endShift = async (endCounts: Record<number, number>) => {
    if (!user) return;
    try {
      await window.SAFE_API.endShift(user, endCounts);
      setShift(null);
      loadData();
    } catch (e: any) { alert(e.message); }
  };

  const analyzeFraudWithAI = async (targetShift: ShiftRecord) => {
    if (!process.env.API_KEY) { alert("API Key missing"); return; }
    setLoadingAI(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const model = ai.models.getGenerativeModel({ model: 'gemini-3-flash-preview' });
      const prompt = `
        Analyze for fraud (Bring Your Own Bottle).
        Discrepancies: ${JSON.stringify(targetShift.discrepancies.map(d => {
           const p = inventory.find(i => i.id === d.inventoryId);
           return { product: p?.bottle_name, diff: d.diff };
        }))}
      `;
      const result = await model.generateContent(prompt);
      await window.SAFE_API.updateAiAnalysis(targetShift.id, result.response.text());
      loadData();
    } catch (error) { alert("AI Analysis failed."); } finally { setLoadingAI(false); }
  };

  const saveSettings = async () => {
    if (!user) return;
    await window.SAFE_API.saveConfig(user, smtpConfig);
    alert("Saved securely.");
    setView('dashboard');
  };

  // --- VIEWS ---

  const LoginView = () => (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-slate-800 p-8 rounded-2xl shadow-2xl border border-slate-700">
        <div className="flex justify-center mb-8"><div className="bg-amber-500/10 p-4 rounded-full border border-amber-500/30"><Shield className="w-12 h-12 text-amber-500" /></div></div>
        <h1 className="text-3xl font-bold text-center text-white mb-2 tracking-tight">SAFE Bar & Lounge</h1>
        <p className="text-center text-slate-400 mb-8">Secure Access & Fraud Elimination System</p>
        <div className="space-y-4">
          <button onClick={() => handleLogin('staff')} className="w-full p-4 bg-slate-700 hover:bg-slate-600 rounded-lg flex items-center gap-4 transition-all group border border-transparent hover:border-amber-500/50"><div className="bg-slate-800 p-2 rounded group-hover:bg-slate-700"><Wine className="w-6 h-6 text-emerald-400" /></div><div className="text-left"><div className="text-white font-semibold">Bar Staff</div><div className="text-slate-400 text-sm">POS & Checkout</div></div></button>
          <button onClick={() => handleLogin('manager')} className="w-full p-4 bg-slate-700 hover:bg-slate-600 rounded-lg flex items-center gap-4 transition-all group border border-transparent hover:border-amber-500/50"><div className="bg-slate-800 p-2 rounded group-hover:bg-slate-700"><Users className="w-6 h-6 text-blue-400" /></div><div className="text-left"><div className="text-white font-semibold">Manager</div><div className="text-slate-400 text-sm">Inventory & Approvals</div></div></button>
          <button onClick={() => handleLogin('owner')} className="w-full p-4 bg-slate-700 hover:bg-slate-600 rounded-lg flex items-center gap-4 transition-all group border border-transparent hover:border-amber-500/50"><div className="bg-slate-800 p-2 rounded group-hover:bg-slate-700"><Lock className="w-6 h-6 text-amber-500" /></div><div className="text-left"><div className="text-white font-semibold">Owner</div><div className="text-slate-400 text-sm">Admin & Analytics</div></div></button>
        </div>
        <div className="mt-8 pt-6 border-t border-slate-700 text-xs text-slate-500 flex justify-between"><span><Cpu size={12} className="inline"/> SQLite: WAL Mode</span><span><Shield size={12} className="inline"/> Audit: Active</span></div>
      </div>
    </div>
  );

  const SettingsModal = () => (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
      <Card className="w-full max-w-lg bg-slate-900 border-slate-600" title="System Configuration">
        <div className="space-y-4">
          <Input label="SMTP User" value={smtpConfig.smtpUser} onChange={(e: any) => setSmtpConfig({...smtpConfig, smtpUser: e.target.value})} placeholder="email@example.com"/>
          <Input label="SMTP Password" type="password" value={smtpConfig.smtpPass} onChange={(e: any) => setSmtpConfig({...smtpConfig, smtpPass: e.target.value})} placeholder="********"/>
          <div className="grid grid-cols-2 gap-4"><Input label="Receiver" value={smtpConfig.smtpTo} onChange={(e: any) => setSmtpConfig({...smtpConfig, smtpTo: e.target.value})}/><Input label="Sender Name" value={smtpConfig.smtpName} onChange={(e: any) => setSmtpConfig({...smtpConfig, smtpName: e.target.value})}/></div>
        </div>
        <div className="flex justify-end gap-3 mt-6"><Button variant="outline" onClick={() => setView('dashboard')}>Cancel</Button><Button variant="success" onClick={saveSettings}><Save size={16}/> Save Securely</Button></div>
      </Card>
    </div>
  );

  const StaffDashboard = () => (
    <div className="grid grid-cols-12 gap-6 h-full">
      <div className="col-span-8 overflow-y-auto pr-2">
        <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2"><Wine className="text-amber-500"/> Select Product</h2>
        <div className="grid grid-cols-3 gap-4">
          {inventory.map(p => (
            <button key={p.id} onClick={() => addToCart(p)} disabled={p.quantity <= 0} className={`bg-slate-800 border border-slate-700 p-4 rounded-xl transition-all text-left group ${p.quantity <= 0 ? 'opacity-50 cursor-not-allowed' : 'hover:bg-slate-700 hover:border-amber-500/50'}`}>
              <div className="flex justify-between items-start mb-2"><span className={`text-xs font-bold px-2 py-1 rounded ${p.category === 'spirits' ? 'bg-purple-900 text-purple-200' : 'bg-blue-900 text-blue-200'}`}>{p.category}</span><span className="text-emerald-400 font-mono">${p.price.toFixed(2)}</span></div>
              <h3 className="text-white font-medium group-hover:text-amber-400 transition-colors">{p.bottle_name}</h3>
              <p className={`text-sm mt-1 font-medium ${p.quantity <= 5 ? 'text-red-400' : 'text-slate-500'}`}>{p.quantity <= 0 ? 'OUT OF STOCK' : `Stock: ${p.quantity}`}</p>
            </button>
          ))}
        </div>
      </div>
      <div className="col-span-4 flex flex-col h-full bg-slate-800 rounded-xl border border-slate-700 shadow-xl overflow-hidden">
        <div className="p-4 bg-slate-900 border-b border-slate-700"><h2 className="text-white font-bold flex items-center gap-2"><FileText size={20}/> Current Order</h2></div>
        <div className="flex-1 overflow-y-auto p-4 space-y-3">{cart.length === 0 ? (<div className="text-center text-slate-500 mt-10">Cart is empty</div>) : (cart.map(item => (<div key={item.id} className="flex justify-between items-center bg-slate-700/50 p-3 rounded"><div><div className="text-white font-medium">{item.bottle_name}</div><div className="text-xs text-slate-400">${item.price.toFixed(2)} x {item.cartQty}</div></div><div className="flex items-center gap-3"><span className="text-white font-mono font-bold">${(item.price * item.cartQty).toFixed(2)}</span><button onClick={() => removeFromCart(item.id)} className="text-red-400 hover:text-red-300"><XCircle size={18}/></button></div></div>)))}</div>
        <div className="p-4 bg-slate-900 border-t border-slate-700 space-y-4">
          <div className="flex justify-between items-center text-lg font-bold text-white"><span>Total</span><span className="text-emerald-400">${cart.reduce((sum, i) => sum + (i.price * i.cartQty), 0).toFixed(2)}</span></div>
          <Button onClick={processSale} disabled={cart.length === 0} className="w-full py-4 text-lg">Complete Sale</Button>
        </div>
      </div>
    </div>
  );

  const ManagerDashboard = () => {
    const [counts, setCounts] = useState<Record<number, number>>({});
    useEffect(() => { if (Object.keys(counts).length === 0) setCounts(inventory.reduce((acc, p) => ({...acc, [p.id]: p.quantity}), {})); }, [inventory]);
    return (
      <div className="space-y-6">
        <div className="flex justify-between items-center"><h2 className="text-2xl font-bold text-white">Shift Management</h2>{!shift || shift.status === 'closed' ? (<Button onClick={startShift} variant="success"><RefreshCw size={18}/> Start New Shift</Button>) : (<div className="flex items-center gap-2 text-emerald-400 bg-emerald-900/20 px-4 py-2 rounded-full border border-emerald-500/30"><RefreshCw size={16} className="animate-spin"/> Shift Active</div>)}</div>
        {shift && shift.status === 'open' && (
           <Card title="End Shift Reconciliation">
             <div className="mb-4 text-slate-400 text-sm">Enter physical count. System calculates discrepancies.</div>
             <div className="bg-slate-900 rounded-lg overflow-hidden border border-slate-700">
               <table className="w-full text-left text-sm"><thead className="bg-slate-800 text-slate-400"><tr><th className="p-3">Product</th><th className="p-3">System Expected</th><th className="p-3">Physical Count</th></tr></thead>
                 <tbody className="divide-y divide-slate-800 text-slate-200">
                   {inventory.map(p => {
                      const start = shift.startStock[p.id] || 0;
                      const sold = shift.transactions.filter(t => t.inventory_id === p.id).reduce((acc, t) => acc + t.quantity, 0);
                      const expected = start - sold;
                      return (<tr key={p.id}><td className="p-3">{p.bottle_name}</td><td className="p-3 font-mono text-blue-400">{expected}</td><td className="p-3"><input type="number" className="bg-slate-800 border border-slate-600 rounded w-20 p-1 text-center" value={counts[p.id] || 0} onChange={(e) => setCounts({...counts, [p.id]: parseInt(e.target.value) || 0})} /></td></tr>);
                   })}
                 </tbody>
               </table>
             </div>
             <div className="mt-6 flex justify-end"><Button variant="danger" onClick={() => endShift(counts)}><Lock size={16}/> Finalize Shift & Lock Data</Button></div>
           </Card>
        )}
      </div>
    );
  };

  const OwnerDashboard = () => (
    <div className="space-y-6">
        <div className="grid grid-cols-4 gap-6">
          <Card className="bg-gradient-to-br from-slate-800 to-slate-800/50"><div className="text-slate-400 text-sm mb-1">Total Transactions</div><div className="text-3xl font-bold text-emerald-400">{transactions.length}</div></Card>
          <Card><div className="text-slate-400 text-sm mb-1">Audit Events</div><div className="text-3xl font-bold text-slate-200">{auditLogs.length}</div></Card>
          <Card><div className="text-slate-400 text-sm mb-1">Status</div><div className="flex items-center gap-2 text-emerald-400 font-medium"><CheckCircle size={16}/> Operational</div></Card>
          <Card className="cursor-pointer hover:bg-slate-700 transition-colors" onClick={() => setView('settings')}><div className="flex items-center justify-between"><div><div className="text-slate-400 text-sm mb-1">Config</div><div className="text-slate-200 font-medium">Settings</div></div><Settings className="text-slate-400"/></div></Card>
        </div>
        <div className="grid grid-cols-3 gap-6">
           <div className="col-span-2 space-y-6">
             <Card title="Latest Shift Analysis" className="h-full">
                {shift && shift.status === 'closed' ? (
                  <div className="space-y-4">
                    <div className="flex justify-between items-center text-sm text-slate-400 border-b border-slate-700 pb-2"><div><span className="mr-4">Shift: {shift.id.slice(-6)}</span><span>{new Date(shift.date).toLocaleString()}</span></div><Button variant="secondary" onClick={() => generatePDFReport(shift, inventory)} className="py-1 text-xs"><Download size={14}/> PDF Report</Button></div>
                    {shift.discrepancies.length ? shift.discrepancies.map((d, i) => { const p = inventory.find(inv => inv.id === d.inventoryId); const isSurplus = d.diff > 0; return (<div key={i} className={`p-4 rounded-lg border flex justify-between items-center ${isSurplus ? 'bg-red-900/20 border-red-500/50' : 'bg-orange-900/20 border-orange-500/50'}`}><div className="flex items-center gap-3">{isSurplus ? <AlertTriangle className="text-red-500"/> : <Search className="text-orange-500"/>}<div><div className="font-bold text-slate-200">{p?.bottle_name || 'Unknown'}</div><div className="text-xs text-slate-400 uppercase tracking-wide">{isSurplus ? 'Surplus (Smuggling)' : 'Loss (Theft)'}</div></div></div><div className="text-right"><div className="text-2xl font-bold text-slate-200">{d.diff > 0 ? '+' : ''}{d.diff}</div><div className="text-xs text-slate-500">Diff</div></div></div>); }) : <div className="text-emerald-400 flex items-center gap-2"><CheckCircle size={16}/> Perfect reconciliation.</div>}
                  </div>
                ) : (<div className="h-40 flex flex-col items-center justify-center text-slate-500"><ClipboardList size={48} className="mb-2 text-emerald-500/20"/><p>No closed shift data.</p></div>)}
             </Card>
             <Card title="Audit Logs"><div className="overflow-x-auto"><table className="w-full text-xs text-left"><thead className="text-slate-400 bg-slate-900/50 uppercase tracking-wider"><tr><th className="p-2">Time</th><th className="p-2">Actor ID</th><th className="p-2">Action</th><th className="p-2">Details</th></tr></thead><tbody className="divide-y divide-slate-700">{auditLogs.slice(0, 8).map(log => (<tr key={log.id} className={log.severity === 'warning' ? 'bg-orange-900/10' : ''}><td className="p-2 font-mono text-slate-500">{new Date(log.created_at).toLocaleTimeString()}</td><td className="p-2 font-medium text-slate-300">{log.actor_id}</td><td className="p-2 text-amber-500">{log.action}</td><td className="p-2 text-slate-400 truncate max-w-[200px]">{log.payload}</td></tr>))}</tbody></table></div></Card>
           </div>
           <div className="col-span-1">
             <Card title="AI Fraud Detective" className="h-full flex flex-col">
               <div className="flex-1 bg-slate-900 rounded p-4 text-sm text-slate-300 overflow-y-auto mb-4 border border-slate-700 font-mono leading-relaxed max-h-[500px]">
                 {loadingAI ? (<div className="flex items-center gap-2 text-amber-400 animate-pulse"><RefreshCw size={14} className="animate-spin"/> Analyzing patterns...</div>) : shift?.aiAnalysis ? (<div className="whitespace-pre-wrap">{shift.aiAnalysis}</div>) : (<div className="text-slate-500 italic">No analysis available.</div>)}
               </div>
               <Button onClick={() => shift && analyzeFraudWithAI(shift)} disabled={loadingAI || !shift} className="w-full"><Users size={16}/> Analyze Latest Shift</Button>
             </Card>
           </div>
        </div>
    </div>
  );

  if (view === 'login') return <LoginView />;
  if (view === 'settings') return <SettingsModal />;

  return (
    <div className="min-h-screen bg-slate-900 text-slate-200 font-sans flex flex-col">
       <header className="bg-slate-800 border-b border-slate-700 h-16 flex items-center justify-between px-6 shadow-md z-10"><div className="flex items-center gap-3"><div className="bg-amber-600 p-1.5 rounded text-white"><Shield size={20}/></div><div><h1 className="font-bold text-white leading-none">SAFE Bar</h1><span className="text-[10px] uppercase tracking-widest text-slate-400">Secure Audit System</span></div></div><div className="flex items-center gap-6"><div className="flex items-center gap-3 px-3 py-1.5 bg-slate-900 rounded-full border border-slate-700"><div className={`w-2 h-2 rounded-full ${user?.role === 'owner' ? 'bg-amber-500' : user?.role === 'manager' ? 'bg-blue-500' : 'bg-emerald-500'}`}></div><span className="text-sm font-medium">{user?.username}</span></div><button onClick={handleLogout} className="text-slate-400 hover:text-white transition-colors"><LogOut size={20}/></button></div></header>
       <div className="flex-1 flex overflow-hidden">
         <nav className="w-64 bg-slate-800 border-r border-slate-700 flex flex-col p-4 space-y-2">
            <button onClick={() => {}} className={`w-full text-left px-4 py-3 rounded-lg flex items-center gap-3 transition-colors ${user?.role === 'staff' ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-900/20' : 'text-slate-400 cursor-not-allowed opacity-50'}`} disabled={user?.role !== 'staff'}><Wine size={18}/> <span>POS / Sales</span></button>
            <button onClick={() => {}} className={`w-full text-left px-4 py-3 rounded-lg flex items-center gap-3 transition-colors ${user?.role === 'manager' ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/20' : 'text-slate-400 cursor-not-allowed opacity-50'}`} disabled={user?.role !== 'manager'}><Database size={18}/> <span>Inventory & Shift</span></button>
            <button onClick={() => {}} className={`w-full text-left px-4 py-3 rounded-lg flex items-center gap-3 transition-colors ${user?.role === 'owner' ? 'bg-amber-600 text-white shadow-lg shadow-amber-900/20' : 'text-slate-400 cursor-not-allowed opacity-50'}`} disabled={user?.role !== 'owner'}><BarChart3 size={18}/> <span>Owner Dashboard</span></button>
         </nav>
         <main className="flex-1 overflow-auto p-8 bg-slate-900">{user?.role === 'staff' && <StaffDashboard />}{user?.role === 'manager' && <ManagerDashboard />}{user?.role === 'owner' && <OwnerDashboard />}</main>
       </div>
    </div>
  );
};

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(<App />);
} else {
  console.error("Target container 'root' not found in DOM.");
}