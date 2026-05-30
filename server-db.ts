import fs from 'fs';
import path from 'path';
import { initializeApp } from 'firebase/app';
import { getFirestore, collection, doc, getDocs, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { Seat, Order, EmailLog, SeatCategory } from './src/types';

// Load config safely
let firebaseConfig: any = null;
const configPath = path.join(process.cwd(), 'firebase-applet-config.json');

if (fs.existsSync(configPath)) {
  try {
    firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch (err) {
    console.error('Failed to parse firebase-applet-config.json:', err);
  }
}

// Check if Firebase config is genuine
const isFirebaseSetup = firebaseConfig && 
                        firebaseConfig.apiKey && 
                        firebaseConfig.projectId && 
                        firebaseConfig.projectId !== 'mock-project-id' &&
                        firebaseConfig.authDomain;

let db: any = null;

if (isFirebaseSetup) {
  try {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app, firebaseConfig.firestoreDatabaseId || '(default)');
    console.log('Firebase Firestore successfully initialized on backend.');
  } catch (err) {
    console.error('Error initializing Firebase on server, falling back to local DB:', err);
  }
}

// Local JSON file database path for fallback & offline persistence
const localDbPath = path.join(process.cwd(), 'local_db.json');

// Pricing per category
const CATEGORY_PRICES: Record<SeatCategory, number> = {
  svip: 3500000,
  platinum: 2800000,
  gold: 2300000,
  silver: 1800000,
  standard: 1500000,
};

// Helper functions to check if seats are sold based on the Google Sheets specification
function isSvipSold(n: number): boolean {
  if (n >= 1 && n <= 72) return true;
  // Row 3 (73 - 108): Re-enabled 73-79, 100-108. Sold: 80-99
  if (n >= 80 && n <= 99) return true;
  // Row 4 (109 - 144): Re-enabled 109-115, 136-144. Sold: 116-135
  if (n >= 116 && n <= 135) return true;
  // Row 5 & Row 7 (145 - 180)
  if (n >= 145 && n <= 180) return true;
  // Row 9 (181 - 198): Sold except 198
  if (n >= 181 && n <= 197) return true;
  return false;
}

function isPlatinumSold(n: number): boolean {
  return n >= 5 && n <= 13;
}

function isGoldSold(n: number): boolean {
  const sold = [
    6, 7, 8, 9,
    26, 27,
    44, 45,
    80, 81,
    10, 11, 12, 13,
    28,
    46
  ];
  return sold.includes(n);
}

function isSilverSold(n: number): boolean {
  if (n === 9 || n === 10) return true;
  if (n === 11) return true;
  if (n >= 61 && n <= 79) return true;
  if (n >= 86 && n <= 99) return true;
  return false;
}

function isStandardSold(n: number): boolean {
  if (n === 9 || n === 10) return true;
  if (n === 11 || n === 12) return true;
  if (n === 30 || n === 31) return true;
  if (n === 109 || (n >= 111 && n <= 122)) return true;
  if (n >= 152 && n <= 156) return true;
  return false;
}

// Generate default concert seating matching the uploaded image exactly
function generateDefaultSeats(): Seat[] {
  const seats: Seat[] = [];
  const now = new Date().toISOString();

  // 1. SVIP - Diamond: 216 seats
  for (let i = 1; i <= 216; i++) {
    const isSold = isSvipSold(i);
    seats.push({
      id: `svip-${i}`,
      category: 'svip',
      number: i,
      price: CATEGORY_PRICES.svip,
      status: isSold ? 'booked' : 'available',
      bookedBy: isSold ? 'giaidiaymuahe_sold@tickets.vn' : null,
      updatedAt: now,
    });
  }

  // 2. Platinum: 59 seats
  for (let i = 1; i <= 59; i++) {
    const isSold = isPlatinumSold(i);
    seats.push({
      id: `platinum-${i}`,
      category: 'platinum',
      number: i,
      price: CATEGORY_PRICES.platinum,
      status: isSold ? 'booked' : 'available',
      bookedBy: isSold ? 'giaidiaymuahe_sold@tickets.vn' : null,
      updatedAt: now,
    });
  }

  // 3. Gold: 108 seats
  for (let i = 1; i <= 108; i++) {
    const isSold = isGoldSold(i);
    seats.push({
      id: `gold-${i}`,
      category: 'gold',
      number: i,
      price: CATEGORY_PRICES.gold,
      status: isSold ? 'booked' : 'available',
      bookedBy: isSold ? 'giaidiaymuahe_sold@tickets.vn' : null,
      updatedAt: now,
    });
  }

  // 4. Silver: 165 seats
  for (let i = 1; i <= 165; i++) {
    const isSold = isSilverSold(i);
    seats.push({
      id: `silver-${i}`,
      category: 'silver',
      number: i,
      price: CATEGORY_PRICES.silver,
      status: isSold ? 'booked' : 'available',
      bookedBy: isSold ? 'giaidiaymuahe_sold@tickets.vn' : null,
      updatedAt: now,
    });
  }

  // 5. Standard: 250 seats
  for (let i = 1; i <= 250; i++) {
    const isSold = isStandardSold(i);
    seats.push({
      id: `standard-${i}`,
      category: 'standard',
      number: i,
      price: CATEGORY_PRICES.standard,
      status: isSold ? 'booked' : 'available',
      bookedBy: isSold ? 'giaidiaymuahe_sold@tickets.vn' : null,
      updatedAt: now,
    });
  }

  return seats;
}

interface LocalDBStructure {
  seats: Record<string, Seat>;
  orders: Record<string, Order>;
  emailLogs: EmailLog[];
  googleSheetsConfig?: {
    accessToken?: string | null;
    spreadsheetId?: string | null;
    spreadsheetUrl?: string | null;
  };
}

function initializeLocalDB(): LocalDBStructure {
  let existingDB: Partial<LocalDBStructure> = {};
  if (fs.existsSync(localDbPath)) {
    try {
      const data = fs.readFileSync(localDbPath, 'utf-8');
      existingDB = JSON.parse(data);
    } catch (err) {
      console.error('Error reading local DB, generating new schema:', err);
    }
  }

  // Always regenerate seats map to make sure the spreadsheet layout and sold state take absolute effect!
  const seatsList = generateDefaultSeats();
  const seatsMap: Record<string, Seat> = {};
  for (const s of seatsList) {
    seatsMap[s.id] = s;
  }

  const initialDB: LocalDBStructure = {
    seats: seatsMap,
    orders: existingDB.orders || {},
    emailLogs: existingDB.emailLogs || [],
    googleSheetsConfig: existingDB.googleSheetsConfig || {}
  };

  saveLocalDB(initialDB);
  return initialDB;
}

function saveLocalDB(data: LocalDBStructure) {
  try {
    fs.writeFileSync(localDbPath, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to write to local_db.json:', err);
  }
}

// In-Memory or file fallback initialization
const localDB = initializeLocalDB();

// Sync local default seats definition up to Firestore once Firebase is provisioned
async function syncToFirestoreIfEmpty() {
  if (!db) return;
  try {
    const querySnapshot = await getDocs(collection(db, 'seats'));
    const defaultSeats = generateDefaultSeats();

    if (querySnapshot.empty) {
      console.log('Firestore is empty. Seeding seats up to Firestore...');
      let count = 0;
      for (const seat of defaultSeats) {
        await setDoc(doc(db, 'seats', seat.id), seat);
        count++;
        if (count % 50 === 0) {
          console.log(`Seeded ${count} seats...`);
        }
      }
      console.log('Completed seeding Firestore database with concert seats.');
    } else {
      console.log('Syncing default sold/available seat states to Firestore...');
      const firestoreSeats: Record<string, Seat> = {};
      querySnapshot.forEach((doc) => {
        firestoreSeats[doc.id] = doc.data() as Seat;
      });

      let updateCount = 0;
      for (const defSeat of defaultSeats) {
        const fsSeat = firestoreSeats[defSeat.id];
        if (fsSeat) {
          const isSystemStateMismatch = 
            // Case 1: Was booked by system but should be available now
            (fsSeat.status === 'booked' && fsSeat.bookedBy === 'giaidiaymuahe_sold@tickets.vn' && defSeat.status === 'available') ||
            // Case 2: Was available but should be booked by system now
            (fsSeat.status === 'available' && defSeat.status === 'booked');

          if (isSystemStateMismatch) {
            await setDoc(doc(db, 'seats', defSeat.id), defSeat);
            updateCount++;
          }
        } else {
          // Missing seat in Firestore entirely
          await setDoc(doc(db, 'seats', defSeat.id), defSeat);
          updateCount++;
        }
      }
      if (updateCount > 0) {
        console.log(`Synced ${updateCount} seat states to Firestore.`);
      } else {
        console.log('All seating states are in sync with Firestore.');
      }
    }
  } catch (error) {
    console.warn('Skipped seeding/syncing Firestore seats:', error);
  }
}

// Trigger in background if DB setup is live
if (db) {
  syncToFirestoreIfEmpty();
}

export const dbService = {
  cleanupExpiredLocks: async (): Promise<void> => {
    const nowTime = Date.now();
    const expiryMs = 5 * 60 * 1000; // 5 minutes in milliseconds
    const nowIso = new Date().toISOString();

    // 1. Cleanup local DB
    let changed = false;
    for (const seatId in localDB.seats) {
      const seat = localDB.seats[seatId];
      if (seat.status === 'locked' && seat.lockedAt) {
        const lockedTime = new Date(seat.lockedAt).getTime();
        if (nowTime - lockedTime > expiryMs) {
          seat.status = seat.bookedBy ? 'booked' : 'available';
          seat.lockedBy = null;
          seat.lockedAt = null;
          seat.updatedAt = nowIso;
          changed = true;
        }
      }
    }
    if (changed) {
      try {
        fs.writeFileSync(localDbPath, JSON.stringify(localDB, null, 2), 'utf-8');
      } catch (err) {
        console.error('Failed to write to local_db.json on cleanup:', err);
      }
    }

    // 2. Cleanup Firestore
    if (db) {
      try {
        const querySnapshot = await getDocs(collection(db, 'seats'));
        if (!querySnapshot.empty) {
          for (const docSnap of querySnapshot.docs) {
            const seat = docSnap.data() as Seat;
            if (seat.status === 'locked' && seat.lockedAt) {
              const lockedTime = new Date(seat.lockedAt).getTime();
              if (nowTime - lockedTime > expiryMs) {
                const seatRef = doc(db, 'seats', seat.id);
                await setDoc(seatRef, {
                  ...seat,
                  status: seat.bookedBy ? 'booked' : 'available',
                  lockedBy: null,
                  lockedAt: null,
                  updatedAt: nowIso
                }, { merge: true });
              }
            }
          }
        }
      } catch (err) {
        console.error('Firestore cleanupExpiredLocks error:', err);
      }
    }
  },

  getSeats: async (): Promise<Seat[]> => {
    try {
      await dbService.cleanupExpiredLocks();
    } catch (e) {
      console.error('Expired locks cleanup error:', e);
    }

    if (db) {
      try {
        const querySnapshot = await getDocs(collection(db, 'seats'));
        if (!querySnapshot.empty) {
          const seats: Seat[] = [];
          querySnapshot.forEach((doc) => {
            seats.push(doc.data() as Seat);
          });
          return seats;
        }
      } catch (err) {
        console.error('Firestore getSeats error, falling back locally:', err);
      }
    }
    return Object.values(localDB.seats);
  },

  lockSeat: async (seatId: string, sessionId: string): Promise<boolean> => {
    try {
      await dbService.cleanupExpiredLocks();
    } catch (e) {
      console.error('Expired locks cleanup error in lockSeat:', e);
    }

    const now = new Date().toISOString();
    const defaultSeat = localDB.seats[seatId];
    if (!defaultSeat) return false;

    if (db) {
      try {
        const seatRef = doc(db, 'seats', seatId);
        // Using setDoc with merge: true ensures that even if standard-227 or other seats
        // do not exist in Firestore yet, we initialize them cleanly with all required attributes.
        await setDoc(seatRef, {
          id: defaultSeat.id,
          category: defaultSeat.category,
          number: defaultSeat.number,
          price: defaultSeat.price,
          status: 'locked',
          lockedBy: sessionId,
          lockedAt: now,
          bookedBy: defaultSeat.bookedBy || null,
          updatedAt: now
        }, { merge: true });

        // Update local memory too
        defaultSeat.status = 'locked';
        defaultSeat.lockedBy = sessionId;
        defaultSeat.lockedAt = now;
        defaultSeat.updatedAt = now;
        saveLocalDB(localDB);
        return true;
      } catch (err) {
        console.error('Firestore lockSeat error, falling back locally:', err);
      }
    }
    
    const seat = localDB.seats[seatId];
    if (seat && (seat.status === 'available' || (seat.status === 'locked' && seat.lockedBy === sessionId))) {
      seat.status = 'locked';
      seat.lockedBy = sessionId;
      seat.lockedAt = now;
      seat.updatedAt = now;
      saveLocalDB(localDB);
      return true;
    }
    return false;
  },

  unlockSeat: async (seatId: string, sessionId: string): Promise<boolean> => {
    const now = new Date().toISOString();
    const defaultSeat = localDB.seats[seatId];
    if (!defaultSeat) return false;

    if (db) {
      try {
        const seatRef = doc(db, 'seats', seatId);
        await setDoc(seatRef, {
          id: defaultSeat.id,
          category: defaultSeat.category,
          number: defaultSeat.number,
          price: defaultSeat.price,
          status: defaultSeat.bookedBy ? 'booked' : 'available',
          lockedBy: null,
          lockedAt: null,
          bookedBy: defaultSeat.bookedBy || null,
          updatedAt: now
        }, { merge: true });

        // Update local memory
        defaultSeat.status = defaultSeat.bookedBy ? 'booked' : 'available';
        defaultSeat.lockedBy = null;
        defaultSeat.lockedAt = null;
        defaultSeat.updatedAt = now;
        saveLocalDB(localDB);
        return true;
      } catch (err) {
        console.error('Firestore unlockSeat error:', err);
      }
    }

    const seat = localDB.seats[seatId];
    if (seat && seat.status === 'locked' && seat.lockedBy === sessionId) {
      seat.status = 'available';
      seat.lockedBy = null;
      seat.lockedAt = null;
      seat.updatedAt = now;
      saveLocalDB(localDB);
      return true;
    }
    return false;
  },

  createOrder: async (order: Order): Promise<boolean> => {
    const now = new Date().toISOString();
    const isReserved = order.status === 'paid' || order.status === 'pending';
    
    if (db) {
      try {
        // Save order document
        await setDoc(doc(db, 'orders', order.id), order);
        
        // Mark seats as booked
        for (const seatId of order.seatIds) {
          const seatRef = doc(db, 'seats', seatId);
          const defaultSeat = localDB.seats[seatId];
          if (defaultSeat) {
            await setDoc(seatRef, {
              id: defaultSeat.id,
              category: defaultSeat.category,
              number: defaultSeat.number,
              price: defaultSeat.price,
              status: isReserved ? 'booked' : 'available',
              bookedBy: isReserved ? order.customerEmail : null,
              lockedBy: null,
              lockedAt: null,
              updatedAt: now
            }, { merge: true });

            // Update local memory too
            defaultSeat.status = isReserved ? 'booked' : 'available';
            defaultSeat.bookedBy = isReserved ? order.customerEmail : null;
            defaultSeat.lockedBy = null;
            defaultSeat.lockedAt = null;
            defaultSeat.updatedAt = now;
          }
        }
        saveLocalDB(localDB);
        return true;
      } catch (err) {
        console.error('Firestore createOrder failed, using local DB fallback:', err);
      }
    }

    // Local DB write
    localDB.orders[order.id] = order;
    
    // Update local seats
    for (const seatId of order.seatIds) {
      const seat = localDB.seats[seatId];
      if (seat) {
        seat.status = isReserved ? 'booked' : 'available';
        seat.bookedBy = isReserved ? order.customerEmail : null;
        seat.lockedBy = null;
        seat.lockedAt = null;
        seat.updatedAt = now;
      }
    }
    saveLocalDB(localDB);
    return true;
  },

  getOrders: async (): Promise<Order[]> => {
    if (db) {
      try {
        const querySnapshot = await getDocs(collection(db, 'orders'));
        const orders: Order[] = [];
        querySnapshot.forEach((doc) => {
          orders.push(doc.data() as Order);
        });
        return orders;
      } catch (err) {
        console.error('Firestore getOrders failed:', err);
      }
    }
    return Object.values(localDB.orders);
  },

  updateOrderStatus: async (orderId: string, status: 'pending' | 'paid' | 'failed'): Promise<boolean> => {
    const now = new Date().toISOString();
    const isReserved = status === 'paid' || status === 'pending';
    
    if (db) {
      try {
        const orderRef = doc(db, 'orders', orderId);
        await updateDoc(orderRef, { status });
        
        // Ensure seats are appropriately set
        const orders = await dbService.getOrders();
        const order = orders.find(o => o.id === orderId);
        if (order) {
          for (const seatId of order.seatIds) {
            const seatRef = doc(db, 'seats', seatId);
            const defaultSeat = localDB.seats[seatId];
            if (defaultSeat) {
              await setDoc(seatRef, {
                status: isReserved ? 'booked' : 'available',
                bookedBy: isReserved ? order.customerEmail : null,
                updatedAt: now
              }, { merge: true });
              
              defaultSeat.status = isReserved ? 'booked' : 'available';
              defaultSeat.bookedBy = isReserved ? order.customerEmail : null;
            }
          }
        }
      } catch (err) {
        console.error('Firestore updateOrderStatus error:', err);
      }
    }

    if (localDB.orders[orderId]) {
      localDB.orders[orderId].status = status;
      const order = localDB.orders[orderId];
      for (const seatId of order.seatIds) {
        const seat = localDB.seats[seatId];
        if (seat) {
          seat.status = isReserved ? 'booked' : 'available';
          seat.bookedBy = isReserved ? order.customerEmail : null;
          seat.updatedAt = now;
        }
      }
      saveLocalDB(localDB);
      return true;
    }
    return false;
  },

  getGoogleSheetsConfig: async () => {
    return localDB.googleSheetsConfig || {};
  },

  saveGoogleSheetsConfig: async (config: { accessToken?: string | null; spreadsheetId?: string | null; spreadsheetUrl?: string | null }) => {
    localDB.googleSheetsConfig = {
      ...(localDB.googleSheetsConfig || {}),
      ...config
    };
    saveLocalDB(localDB);
    return true;
  },

  getEmailLogs: async (): Promise<EmailLog[]> => {
    return localDB.emailLogs;
  },

  addEmailLog: async (log: EmailLog): Promise<void> => {
    localDB.emailLogs.unshift(log); // newest first
    saveLocalDB(localDB);
  },

  isFirebaseConfigured: (): boolean => {
    return isFirebaseSetup;
  }
};
