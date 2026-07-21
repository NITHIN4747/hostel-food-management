import React, { createContext, useState, useEffect, ReactNode } from 'react';
import { User as FirebaseUser, onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import {
  signInWithEmail,
  registerWithEmail as registerUser,
  signOut as authSignOut,
  getUserData
} from '../firebase/auth';

interface UserData {
  id?: number;
  uid: string;
  email: string;
  displayName: string;
  role: 'student' | 'admin' | 'kitchen' | 'warden';
  hostelRoom?: string;
}

interface AuthContextType {
  currentUser: FirebaseUser | null;
  userData: UserData | null;
  login: (email: string, password: string, role?: 'student' | 'admin' | 'kitchen') => Promise<void>;
  register: (email: string, password: string, data: Omit<UserData, 'uid'>) => Promise<any>;
  logout: () => Promise<void>;
  loading: boolean;
}

export const AuthContext = createContext<AuthContextType>({
  currentUser: null,
  userData: null,
  login: async () => { },
  register: async () => { },
  logout: async () => { },
  loading: true
});

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(null);
  const [userData, setUserData] = useState<UserData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const login = async (email: string, password: string, role?: 'student' | 'admin' | 'kitchen') => {
    // First authenticate the user
    const userCredential = await signInWithEmail(email, password);

    // If role is provided, validate it against the Firestore role
    if (userCredential.user) {
      const user = userCredential.user;

      // Check if user already exists in Firestore
      const userDoc = await getDoc(doc(db, 'users', user.uid));

      if (userDoc.exists()) {
        const userData = userDoc.data();

        // Validate role selection
        if (role && userData.role !== role) {
          // Sign out immediately so they are not logged in with incorrect session state
          await authSignOut();
          throw new Error(`Invalid role selected for this account. Your registered role is: ${userData.role}`);
        }
      } else {
        // Create new user document with the selected role if it doesn't exist
        const defaultRole = role || 'student';
        await setDoc(doc(db, 'users', user.uid), {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName || email.split('@')[0],
          role: defaultRole
        });
      }

      // Refresh user data
      await fetchUserData(user);
    }
  };

  const register = async (email: string, password: string, data: Omit<UserData, 'uid'>) => {
    try {
      const { user, error } = await registerUser(email, password, data.displayName, data.role, data.hostelRoom);

      if (error || !user) {
        throw new Error(error ?? 'Registration failed');
      }

      return { user };
    } catch (error) {
      console.error('Registration error in AuthContext:', error);
      throw error;
    }
  };

  const logout = async () => {
    await authSignOut();
  };

  // Fetch user data from Firestore
  const fetchUserData = async (user: FirebaseUser) => {
    try {
      const userDoc = await getDoc(doc(db, 'users', user.uid));

      if (userDoc.exists()) {
        const firestoreData = userDoc.data() as UserData;

        // Sync user with local Express database to get/create their integer ID
        let backendUser;
        try {
          const res = await fetch(`/api/users/by-username/${firestoreData.email}`);
          if (res.ok) {
            backendUser = await res.json();
          } else if (res.status === 404) {
            // User does not exist in Express DB, auto-create a synchronized user record
            const createRes = await fetch('/api/users', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                username: firestoreData.email,
                password: 'firebase-auth-dummy',
                displayName: firestoreData.displayName,
                role: firestoreData.role,
                roomNumber: firestoreData.hostelRoom || '',
                hostelId: 'h1',
                academicYear: '2026-2027',
                totalMealFees: 6750
              }),
            });
            if (createRes.ok) {
              backendUser = await createRes.json();
            } else {
              console.error('Failed to create synced backend user:', await createRes.text());
            }
          }
        } catch (apiErr) {
          console.error('Error synchronizing user with backend API:', apiErr);
        }

        setUserData({
          ...firestoreData,
          id: backendUser ? backendUser.id : undefined,
        });
      } else {
        console.log('No user data found in Firestore');
        setUserData(null);
      }
    } catch (error) {
      console.error('Error fetching user data:', error);
      setUserData(null);
    }
  };

  // Listen for auth state changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);

      if (user) {
        await fetchUserData(user);
      } else {
        setUserData(null);
      }

      setLoading(false);
    });

    return unsubscribe;
  }, []);

  const value = {
    currentUser,
    userData,
    login,
    register,
    logout,
    loading
  };

  return (
    <AuthContext.Provider value={value}>
      {!loading && children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  return React.useContext(AuthContext);
};