export function ColumnControls({ columns, move }) {
  return <details className="calm-disclosure"><summary>Column controls</summary>
    <p>Move columns with these buttons. To resize a column, focus its header separator and use the left or right arrow key. Hold Shift for a larger step.</p>
    <ol className="calm-column-controls">{columns.map((column, index) => {
      const name = String(column.columnDef.header);
      return <li key={column.id}><span>{name}</span><div><button type="button" className="calm-button secondary" aria-label={`Move ${name} left`} disabled={index === 0} onClick={() => move(column.id, -1)}>← Left</button><button type="button" className="calm-button secondary" aria-label={`Move ${name} right`} disabled={index === columns.length - 1} onClick={() => move(column.id, 1)}>Right →</button></div></li>;
    })}</ol>
  </details>;
}
