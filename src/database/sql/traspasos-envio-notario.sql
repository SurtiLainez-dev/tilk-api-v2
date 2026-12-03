-- Ejecutar antes de desplegar el backend que registra ENVIADO AL NOTARIO.
ALTER TABLE proceso_traspasos
    MODIFY COLUMN estado ENUM(
        'CREADO',
        'NO PROCEDE - VENTA NO CANCELADA',
        'NO PROCEDE - FALTA DOCUMENTACION',
        'CASO ENVIADO',
        'CASO RETORNADO EXITOSAMENTE',
        'CASO ENVIADO AL IP',
        'LISTO PARA ENTREGA',
        'ENTREGADO',
        'REENVIADO',
        'TRASPASO RECIBIDO',
        'ENVIADO AL NOTARIO'
    ) NOT NULL;

-- Conserva el avance de los lotes que ya registraron su envío al bufete.
UPDATE proceso_traspasos AS p
SET p.estado = 'ENVIADO AL NOTARIO'
WHERE p.estado = 'CASO ENVIADO'
  AND EXISTS (
      SELECT 1
      FROM proceso_traspaso_lote_cuerpos AS b
      JOIN proceso_traspaso_lotes AS l ON l.id = b.proceso_traspaso_lotes_id
      WHERE b.proceso_traspaso_id = p.id
        AND b.estado <> 'RECHAZADA'
        AND l.fecha_enviado_bufete IS NOT NULL
  );
