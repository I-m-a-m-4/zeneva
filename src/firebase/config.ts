export const isStressTestLab = process.env.NEXT_PUBLIC_STRESS_TEST_LAB === '1';

if (isStressTestLab && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID !== 'demo-zeneva-lab') {
  throw new Error('Stress Test Lab requires the isolated demo Firebase project.');
}

export const firebaseConfig = isStressTestLab ? {
  projectId: 'demo-zeneva-lab',
  appId: 'demo-zeneva-lab',
  apiKey: 'demo-zeneva-lab-key',
  authDomain: '127.0.0.1',
  storageBucket: 'demo-zeneva-lab.invalid',
  messagingSenderId: '000000000000',
} : {
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || 'studio-3699136485-6747d.firebaseapp.com',
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
};
