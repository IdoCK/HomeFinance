import { toast } from 'sonner';
import { isBrowserDemo } from '@/lib/browser-demo';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { layoutKey, saveLayout, type Layout, type SavedLayout } from './dashboard-layout';

// A change always targets the profile and revision that were visible when it was made.
export function useDashboardChanges() {
  const client=useQueryClient();
  return useMutation({
    mutationFn:({owner,update}:{owner?:number;update:SavedLayout})=>saveLayout(owner,update),
    onMutate:async ({owner, update})=>{
      const queryKey=layoutKey(owner);
      await client.cancelQueries({queryKey});
      const previous=client.getQueryData<SavedLayout>(queryKey);
      client.setQueryData(queryKey, update);
      return {previous};
    },
    onSuccess:(saved,{owner})=>{
      client.setQueryData(layoutKey(owner),saved);
      toast.success(isBrowserDemo ? 'Demo layout updated' : 'Dashboard saved', {id:'dashboard'});
    },
    onError:(_error,{owner},context)=>{
      const queryKey=layoutKey(owner);
      toast.error('Could not save the dashboard', {id:'dashboard'});
      if(context?.previous) client.setQueryData(queryKey,context.previous);
      void client.invalidateQueries({queryKey});
    },
  });
}

export function moveBlock(layout:Layout,from:number,to:number):Layout {
  if(from===to || !layout.widgets[from] || !layout.widgets[to]) return layout;
  const widgets=[...layout.widgets];
  widgets.splice(to,0,...widgets.splice(from,1));
  return {...layout,widgets};
}
