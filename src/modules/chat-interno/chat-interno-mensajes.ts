import type { EntityManager } from 'typeorm';

export const usuarioInterno = 'u.estado=1 AND u.cliente_id IS NULL AND (u.tipo_usuario_id=1 OR u.colaborador_id IS NOT NULL)';

export async function obtenerConversacionInterna(db: EntityManager, usuario: string, destinatario: string) {
    const [a, b] = BigInt(usuario) < BigInt(destinatario) ? [usuario, destinatario] : [destinatario, usuario];
    await db.query(`INSERT INTO chat_conversaciones (usuario_a_id,usuario_b_id) VALUES (?,?)
        ON DUPLICATE KEY UPDATE id=id`, [a, b]);
    const [fila] = await db.query('SELECT CAST(id AS CHAR) id FROM chat_conversaciones WHERE usuario_a_id=? AND usuario_b_id=?', [a, b]);
    return fila.id as string;
}

export async function actualizarMensajeInterno(db: EntityManager, conversacion: string, mensaje: string, destinatario: string) {
    await db.query(`INSERT INTO chat_confirmaciones (mensaje_id,usuario_id) VALUES (?,?)
        ON DUPLICATE KEY UPDATE mensaje_id=mensaje_id`, [mensaje, destinatario]);
    await db.query(`UPDATE chat_conversaciones SET ultima_actividad_at=GREATEST(ultima_actividad_at,
        (SELECT created_at FROM chat_mensajes WHERE id=?)) WHERE id=?`, [mensaje, conversacion]);
}
