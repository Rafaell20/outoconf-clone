'use client';

import {createContext,useContext} from 'react';

// A interface recebe só o modo da conta. A autorização de cada ação cabe ao servidor.
export const Producao=createContext(false);
export const useProducao=()=>useContext(Producao);
