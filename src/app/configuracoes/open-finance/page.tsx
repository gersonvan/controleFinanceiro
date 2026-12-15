import OpenFinance from "@/components/OpenFinance";

export default function OpenFinancePage() {
  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Open Finance</h1>
        <p className="text-sm text-slate-500 mt-1">
          Conecte seus bancos pelo MeuPluggy e os lançamentos chegam sozinhos, todo dia, sem importar extrato.
          Cada conta ou cartão conectado cai numa conta sua do Prumo.
        </p>
      </div>
      <OpenFinance />
    </div>
  );
}
