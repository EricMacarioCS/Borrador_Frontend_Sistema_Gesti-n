/**
 * Plano de asientos de una sala (`asiento_plantilla`). Las columnas sin asiento son pasillos: así el plano
 * irregular se guarda sin columnas nuevas. Solo afecta a las funciones que se creen después.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import SeatPlanEditor, { capacityOf, planOf } from './SeatPlanEditor'
import { keys, useSeatTemplate } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { Room } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import StateView from '@/shared/ui/StateView'
import { useSyncedState } from '@/shared/hooks/draft'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { clone } from '@/shared/lib/clone'

export default function SeatTemplateDialog({ room, onClose }: { room: Room | null; onClose: () => void }) {
  const store = useSession()
  const { complexes } = useServices()
  const queryClient = useQueryClient()
  const template = useSeatTemplate(room?.id ?? null)

  const saved = template.data?.rows
  const [plan, setPlan] = useSyncedState([saved], () => planOf(clone(saved ?? [])))
  const { rows } = plan

  const dirty = JSON.stringify(rows) !== JSON.stringify(saved ?? [])
  const capacity = capacityOf(rows)

  const save = useMutation({
    mutationFn: () => complexes.saveSeatTemplate({ roomId: room!.id, version: template.data!.version, rows }),
    onSuccess: async result => {
      queryClient.setQueryData(keys.seatTemplate(result.roomId), result)
      void queryClient.invalidateQueries({ queryKey: keys.allRooms() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      await store.loadReference()
      toast(`Plano guardado: ${capacity} asientos.`)
      onClose()
    },
    onError: toastError
  })
  async function confirmSave() {
    if (!await confirmAction({
      title: 'Cuidado: cambia el plano',
      text: `El plano define los ${capacity} asientos que se venden en esta sala. Las funciones que se programen después usan el plano nuevo; las ya programadas conservan el anterior.`,
      confirmLabel: 'Sí, guardar el plano',
      danger: true
    })) return
    save.mutate()
  }

  return (
    <BaseDialog open={!!room} label={room ? `Plano de la sala ${room.number}` : 'Plano'} eyebrow={room ? `${store.complexName(room.complexId)} · ${room.type.name}` : undefined}
      size="wide" dirty={dirty} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn btn-primary" disabled={!dirty || !capacity || save.isPending} onClick={() => void confirmSave()}>Guardar plano</button>
      </>}>
      <StateView loading={template.isPending} error={template.error} skeleton="block" onRetry={() => void template.refetch()}>
        <SeatPlanEditor plan={plan} onChange={setPlan}
          hint="Los cambios aplican a las funciones que se creen después; las ya programadas conservan su plano." />
      </StateView>
    </BaseDialog>
  )
}
