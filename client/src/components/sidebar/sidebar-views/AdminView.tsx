import { deleteRoom, demoteMember, promoteMember, removeMember, transferOwnership, updateChatMode, updateDrawingMode, updateFileMode, updateMemberPermissions } from "@/api/roomsApi"
import { useAppContext } from "@/context/AppContext"
import useResponsive from "@/hooks/useResponsive"
import type { ChatMode, DrawingMode, FileMode, ManualPermission, RoomRole } from "@/types/room"
import { loadRoomAuth } from "@/utils/roomAuth"
import { canDeleteRoom, canDemoteAdminToUser, canPromoteUserToAdmin, canRemoveUserFromRoom, canTransferOwnershipTo } from "@/utils/roomPermissions"
import { useEffect, useMemo, useState } from "react"
import toast from "react-hot-toast"
import Avatar from "react-avatar"
import { FaUserPlus } from "react-icons/fa"
import { MdCheck, MdDelete } from "react-icons/md"
import { RiArrowDownSLine } from "react-icons/ri"
import { PiCaretDownBold } from "react-icons/pi"
import { BsThreeDotsVertical } from "react-icons/bs"

function AdminView() {
	const { viewHeight } = useResponsive()
	const { currentUser, room } = useAppContext()
	const [loading, setLoading] = useState(false)
	const [roomPermissionsOpen, setRoomPermissionsOpen] = useState(true)
	const [openPermissionsUserId, setOpenPermissionsUserId] = useState<string | null>(null)
	const [memberLoading, setMemberLoading] = useState<Record<string, boolean>>({})

	const roomId = currentUser.roomId

	// Read token from localStorage each render so it stays fresh
	// (roomAuth can be written after join/role changes without changing roomId)
	const token = roomId ? loadRoomAuth(roomId)?.token || null : null

	// Per spec: room state is authored by the server and updates ONLY via ROOM_UPDATED socket events.
	// (Hydration happens on join/reconnect; no local setRoom here.)

	const actorRole = useMemo<RoomRole>(() => {
		const selfId = currentUser.userId || (roomId ? loadRoomAuth(roomId)?.userId : undefined)
		const member = room?.members.find((m) => m.id === selfId)
		return (member?.role || currentUser.role || "USER") as RoomRole
	}, [currentUser.role, currentUser.userId, room?.members, roomId])

	useEffect(() => {
		const onDocMouseDown = (e: MouseEvent) => {
			if (!openPermissionsUserId) return
			const target = e.target as HTMLElement | null
			if (!target) return
			if (target.closest('[data-admin-perm="true"]')) return
			setOpenPermissionsUserId(null)
		}
		document.addEventListener("mousedown", onDocMouseDown)
		return () => document.removeEventListener("mousedown", onDocMouseDown)
	}, [openPermissionsUserId])

	const setMemberBusy = (userId: string, busy: boolean) => {
		setMemberLoading((prev) => ({ ...prev, [userId]: busy }))
	}

	const onUpdateMemberPermissions = async (
		targetUserId: string,
		permissions: { chatPermission?: ManualPermission; filePermission?: ManualPermission; fileManagePermission?: ManualPermission; drawingPermission?: ManualPermission },
	) => {
		if (!roomId || !token) return
		setMemberBusy(targetUserId, true)
		try {
			await updateMemberPermissions(roomId, targetUserId, permissions, token)
			toast.success("Member permissions updated")
			setOpenPermissionsUserId(null)
		} catch (err) {
			toast.error((err as Error)?.message || "Update failed")
		} finally {
			setMemberBusy(targetUserId, false)
		}
	}

	const getManual = (value: ManualPermission | undefined): ManualPermission => value ?? "INHERIT"
	const canManageTarget = (actor: RoomRole, target: RoomRole): boolean => {
		if (actor === "OWNER") return target !== "OWNER"
		if (actor === "ADMIN") return target === "USER"
		return false
	}

	const onChatModeChange = async (next: ChatMode) => {
		if (!roomId || !token) return
		setLoading(true)
		try {
			await updateChatMode(roomId, next, token)
			toast.success("Chat mode updated")
		} catch (err) {
			toast.error((err as Error)?.message || "Update failed")
		} finally {
			setLoading(false)
		}
	}

	const onFileModeChange = async (next: FileMode) => {
		if (!roomId || !token) return
		setLoading(true)
		try {
			await updateFileMode(roomId, next, token)
			toast.success("File mode updated")
		} catch (err) {
			toast.error((err as Error)?.message || "Update failed")
		} finally {
			setLoading(false)
		}
	}

	const onDrawingModeChange = async (next: DrawingMode) => {
		if (!roomId || !token) return
		setLoading(true)
		try {
			await updateDrawingMode(roomId, next, token)
			toast.success("Drawing mode updated")
		} catch (err) {
			toast.error((err as Error)?.message || "Update failed")
		} finally {
			setLoading(false)
		}
	}

	const onPromote = async (targetUserId: string) => {
		if (!roomId || !token) return
		try {
			await promoteMember(roomId, targetUserId, token)
			toast.success("User promoted")
		} catch (err) {
			toast.error((err as Error)?.message || "Promote failed")
		}
	}

	const onDemote = async (targetUserId: string) => {
		if (!roomId || !token) return
		try {
			await demoteMember(roomId, targetUserId, token)
			toast.success("User demoted")
		} catch (err) {
			toast.error((err as Error)?.message || "Demote failed")
		}
	}

	const onRemove = async (targetUserId: string, username: string) => {
		if (!roomId || !token) return
		const ok = window.confirm(`Remove ${username} from this room?`)
		if (!ok) return
		try {
			await removeMember(roomId, targetUserId, token)
			toast.success("User removed")
		} catch (err) {
			toast.error((err as Error)?.message || "Remove failed")
		}
	}

	const onTransferOwnership = async (targetUserId: string, username: string) => {
		if (!roomId || !token) return
		const ok = window.confirm(`Transfer ownership to ${username}?`)
		if (!ok) return
		try {
			await transferOwnership(roomId, targetUserId, token)
			toast.success("Ownership transferred")
		} catch (err) {
			toast.error((err as Error)?.message || "Transfer failed")
		}
	}

	const onDeleteRoom = async () => {
		if (!roomId || !token) return
		const ok = window.confirm("Delete this room? This cannot be undone.")
		if (!ok) return
		try {
			await deleteRoom(roomId, token)
			toast.success("Room deleted")
		} catch (err) {
			toast.error((err as Error)?.message || "Delete failed")
		}
	}

	const members = room?.members || []
	const totalUsers = members.length
	const adminsCount = members.filter((m) => m.role === "ADMIN" || m.role === "OWNER").length
	const chatMode = room?.chatMode || "ALL"
	const fileMode = (room as unknown as { fileMode?: FileMode } | null)?.fileMode || "ALL"
	const drawingMode = (room as unknown as { drawingMode?: DrawingMode } | null)?.drawingMode || "ALL"

	return (
		<div className="flex flex-col p-4" style={{ height: viewHeight }}>
			<div className="flex items-start justify-between gap-3">
				<div className="flex flex-col">
					<div className="flex items-center gap-2">
						<h1 className="text-lg font-semibold">Admin Panel</h1>
					</div>
					<p className="text-xs text-gray-400">Manage users and permissions</p>
				</div>
				<div className="flex items-center gap-2">
					{canDeleteRoom(actorRole) && (
						<button
							className="h-9 rounded-md bg-danger px-3 text-xs font-semibold leading-none text-white outline-none transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
							onClick={() => void onDeleteRoom()}
							disabled={loading || !roomId || !token}
							title={!token ? "Join first to get a token" : "Delete room"}
						>
							Delete Room
						</button>
					)}
				</div>
			</div>

			{!roomId || !token ? (
				<p className="text-sm text-gray-400">Not authenticated for this room.</p>
			) : !room ? (
				<p className="text-sm text-gray-400">Room state is still loading…</p>
			) : (
				<div className="flex flex-1 flex-col gap-3 pt-3 min-h-0">
					<div className="grid grid-cols-2 gap-3">
						<div className="rounded-lg border border-darkHover bg-dark p-3">
							<p className="text-xs text-gray-400">Total Users</p>
							<p className="pt-1 text-2xl font-semibold">{totalUsers}</p>
						</div>
						<div className="rounded-lg border border-darkHover bg-dark p-3">
							<p className="text-xs text-gray-400">Admins</p>
							<p className="pt-1 text-2xl font-semibold">{adminsCount}</p>
						</div>
					</div>

					{(actorRole === "OWNER" || actorRole === "ADMIN") && (
						<div className="rounded-lg border border-darkHover bg-dark">
							<button
								className="flex w-full items-center justify-between gap-3 p-3 text-left"
								onClick={() => setRoomPermissionsOpen((prev) => !prev)}
								aria-expanded={roomPermissionsOpen}
								aria-label="Toggle room permissions"
								type="button"
							>
								<p className="text-sm font-semibold">Room permissions</p>
								<RiArrowDownSLine
									size={22}
									className={"text-white transition-transform " + (roomPermissionsOpen ? "rotate-180" : "rotate-0")}
								/>
							</button>

							{roomPermissionsOpen && (
								<div className="flex flex-col gap-3 px-3 pb-3">
									<div className="flex flex-col gap-1">
										<label className="text-xs text-gray-300">Who can chat</label>
										<div className="relative w-full">
											<select
												className="w-full rounded-md border-none bg-darkHover px-3 py-2 pr-9 text-xs text-white outline-none disabled:cursor-not-allowed disabled:opacity-50"
												value={chatMode}
												onChange={(e) => void onChatModeChange(e.target.value as ChatMode)}
												disabled={loading}
												aria-label="Chat permissions"
											>
												<option value="ALL">Everyone</option>
												<option value="HOST_ONLY">Host & admins</option>
											</select>
											<PiCaretDownBold size={14} className="pointer-events-none absolute right-3 top-1/2 z-10 -translate-y-1/2 text-white" />
										</div>
									</div>

									<div className="flex flex-col gap-1">
										<label className="text-xs text-gray-300">Who can modify files</label>
										<div className="relative w-full">
											<select
												className="w-full rounded-md border-none bg-darkHover px-3 py-2 pr-9 text-xs text-white outline-none disabled:cursor-not-allowed disabled:opacity-50"
												value={fileMode}
												onChange={(e) => void onFileModeChange(e.target.value as FileMode)}
												disabled={loading}
												aria-label="File permissions"
											>
												<option value="ALL">Everyone</option>
												<option value="HOST_ONLY">Host & admins</option>
											</select>
											<PiCaretDownBold size={14} className="pointer-events-none absolute right-3 top-1/2 z-10 -translate-y-1/2 text-white" />
										</div>
									</div>

									<div className="flex flex-col gap-1">
										<label className="text-xs text-gray-300">Who can use drawing</label>
										<div className="relative w-full">
											<select
												className="w-full rounded-md border-none bg-darkHover px-3 py-2 pr-9 text-xs text-white outline-none disabled:cursor-not-allowed disabled:opacity-50"
												value={drawingMode}
												onChange={(e) => void onDrawingModeChange(e.target.value as DrawingMode)}
												disabled={loading}
												aria-label="Drawing permissions"
											>
												<option value="ALL">Everyone</option>
												<option value="HOST_ONLY">Host & admins</option>
											</select>
											<PiCaretDownBold size={14} className="pointer-events-none absolute right-3 top-1/2 z-10 -translate-y-1/2 text-white" />
										</div>
									</div>
								</div>
							)}
						</div>
					)}

					<div className="pt-1">
						<p className="text-sm font-semibold">Room Members ({members.length})</p>
					</div>
					<div className="flex flex-1 flex-col gap-3 overflow-y-auto min-h-0">
						{members.length === 0 && !loading ? (
							<p className="text-sm text-gray-400">No members found.</p>
						) : (
							members.map((m) => {
							const selfId = currentUser.userId || (roomId ? loadRoomAuth(roomId)?.userId : undefined)
							const isSelf = !!selfId && m.id === selfId
							const showPromote = !isSelf && canPromoteUserToAdmin(actorRole, m.role)
							const showDemote = !isSelf && canDemoteAdminToUser(actorRole, m.role)
							const showRemove = !isSelf && canRemoveUserFromRoom(actorRole, m.role)
							const showTransfer = !isSelf && canTransferOwnershipTo(actorRole, m.role)
							const showPermMenu = (actorRole === "OWNER" || actorRole === "ADMIN") && !isSelf
							const canEditTarget = !isSelf && canManageTarget(actorRole, m.role)
							const isMemberBusy = !!memberLoading[m.id]
							const chatPerm = getManual(m.chatPermission)
							const filePerm = getManual(m.filePermission)
							const fileManagePerm = getManual((m as unknown as { fileManagePermission?: ManualPermission } | null)?.fileManagePermission)
													const drawingPerm = getManual((m as unknown as { drawingPermission?: ManualPermission } | null)?.drawingPermission)

							return (
								<div
									key={m.id}
									className="flex items-center justify-between gap-3 rounded-lg border border-darkHover bg-dark p-3"
								>
									<div className="flex min-w-0 items-center gap-3">
										<div className="relative">
												<Avatar name={m.name} size="44" round={"12px"} />
											<span
												className={
													"absolute right-0 top-0 h-3 w-3 rounded-full border border-darkHover " +
														(m.online ? "bg-green-500" : "bg-danger")
												}
											/>
										</div>

										<div className="min-w-0">
											<div className="flex items-center gap-2">
													<p className="truncate text-sm font-semibold">{m.name}</p>
												{isSelf && (
													<span className="rounded-md bg-primary px-2 py-0.5 text-[10px] font-semibold text-black">You</span>
												)}
											</div>
											<p className="text-xs text-gray-400">
												{m.role === "OWNER" ? "Owner" : m.role === "ADMIN" ? "Admin" : "User"} • {m.online ? "online" : "offline"}
											</p>
										</div>
									</div>

									<div className="relative flex flex-shrink-0 items-center gap-2">
											{showTransfer && (
												<button
													className="rounded-md bg-white px-3 py-2 text-xs text-black"
													title="Transfer ownership"
													onClick={() => void onTransferOwnership(m.id, m.name)}
												>
													Make Owner
												</button>
											)}
										{showPromote && (
											<button
												className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-black"
												title="Promote"
													onClick={() => void onPromote(m.id)}
											>
												<FaUserPlus size={16} />
											</button>
										)}

									{showPermMenu && (
										<button
											data-admin-perm="true"
											className="flex h-9 w-9 items-center justify-center rounded-md bg-darkHover text-white disabled:cursor-not-allowed disabled:opacity-50"
											aria-label={`Open permissions menu for ${m.name}`}
											title={!canEditTarget ? "You don't have permission to edit this user" : "Member permissions"}
											disabled={!canEditTarget || isMemberBusy}
											onClick={() => setOpenPermissionsUserId((prev) => (prev === m.id ? null : m.id))}
										>
											<BsThreeDotsVertical size={16} />
										</button>
									)}

									{openPermissionsUserId === m.id && (
										<div
											data-admin-perm="true"
											className="absolute right-0 top-10 z-50 w-56 max-h-80 overflow-y-auto rounded-lg border border-darkHover bg-dark p-2"
											role="menu"
											aria-label={`Permissions menu for ${m.name}`}
										>
											<p className="px-2 pb-1 text-xs font-semibold text-gray-300">Chat Permission</p>
											<button
												className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
												disabled={!canEditTarget || isMemberBusy}
												onClick={() => void onUpdateMemberPermissions(m.id, { chatPermission: "ALLOW" })}
												aria-label="Allow chat"
											>
												<span>Allow chat</span>
												{chatPerm === "ALLOW" && <MdCheck size={16} />}
											</button>
											<button
												className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
												disabled={!canEditTarget || isMemberBusy}
												onClick={() => void onUpdateMemberPermissions(m.id, { chatPermission: "DENY" })}
												aria-label="Deny chat"
											>
												<span>Deny chat</span>
												{chatPerm === "DENY" && <MdCheck size={16} />}
											</button>
											<button
												className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
												disabled={!canEditTarget || isMemberBusy}
												onClick={() => void onUpdateMemberPermissions(m.id, { chatPermission: "INHERIT" })}
												aria-label="Inherit chat permission"
											>
												<span>Inherit room setting</span>
												{chatPerm === "INHERIT" && <MdCheck size={16} />}
											</button>

											<div className="my-2 h-px w-full bg-darkHover" />

											<p className="px-2 pb-1 text-xs font-semibold text-gray-300">File Permission</p>
											<button
												className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
												disabled={!canEditTarget || isMemberBusy}
												onClick={() => void onUpdateMemberPermissions(m.id, { filePermission: "ALLOW" })}
												aria-label="Allow file edit"
											>
												<span>Allow file edit</span>
												{filePerm === "ALLOW" && <MdCheck size={16} />}
											</button>
											<button
												className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
												disabled={!canEditTarget || isMemberBusy}
												onClick={() => void onUpdateMemberPermissions(m.id, { filePermission: "DENY" })}
												aria-label="Deny file edit"
											>
												<span>Deny file edit</span>
												{filePerm === "DENY" && <MdCheck size={16} />}
											</button>
											<button
												className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
												disabled={!canEditTarget || isMemberBusy}
												onClick={() => void onUpdateMemberPermissions(m.id, { filePermission: "INHERIT" })}
												aria-label="Inherit file permission"
											>
												<span>Inherit room setting</span>
												{filePerm === "INHERIT" && <MdCheck size={16} />}
											</button>

											<div className="my-2 h-px w-full bg-darkHover" />

											<p className="px-2 pb-1 text-xs font-semibold text-gray-300">File Rename/Delete</p>
											<button
												className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
												disabled={!canEditTarget || isMemberBusy}
												onClick={() => void onUpdateMemberPermissions(m.id, { fileManagePermission: "ALLOW" })}
												aria-label="Allow file rename/delete"
											>
												<span>Allow rename/delete</span>
												{fileManagePerm === "ALLOW" && <MdCheck size={16} />}
											</button>
											<button
												className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
												disabled={!canEditTarget || isMemberBusy}
												onClick={() => void onUpdateMemberPermissions(m.id, { fileManagePermission: "DENY" })}
												aria-label="Deny file rename/delete"
											>
												<span>Deny rename/delete</span>
												{fileManagePerm === "DENY" && <MdCheck size={16} />}
											</button>
											<button
												className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
												disabled={!canEditTarget || isMemberBusy}
												onClick={() => void onUpdateMemberPermissions(m.id, { fileManagePermission: "INHERIT" })}
												aria-label="Inherit file rename/delete permission"
											>
												<span>Inherit (users default off; admins default on)</span>
												{fileManagePerm === "INHERIT" && <MdCheck size={16} />}
											</button>

															<div className="my-2 h-px w-full bg-darkHover" />

															<p className="px-2 pb-1 text-xs font-semibold text-gray-300">Drawing Permission</p>
															<button
																className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
																disabled={!canEditTarget || isMemberBusy}
																onClick={() => void onUpdateMemberPermissions(m.id, { drawingPermission: "ALLOW" })}
																aria-label="Allow drawing"
															>
																<span>Allow drawing</span>
																{drawingPerm === "ALLOW" && <MdCheck size={16} />}
															</button>
															<button
																className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
																disabled={!canEditTarget || isMemberBusy}
																onClick={() => void onUpdateMemberPermissions(m.id, { drawingPermission: "DENY" })}
																aria-label="Deny drawing"
															>
																<span>Deny drawing</span>
																{drawingPerm === "DENY" && <MdCheck size={16} />}
															</button>
															<button
																className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs hover:bg-darkHover disabled:cursor-not-allowed disabled:opacity-50"
																disabled={!canEditTarget || isMemberBusy}
																onClick={() => void onUpdateMemberPermissions(m.id, { drawingPermission: "INHERIT" })}
																aria-label="Inherit drawing permission"
															>
																<span>Inherit room setting</span>
																{drawingPerm === "INHERIT" && <MdCheck size={16} />}
															</button>
										</div>
									)}
										{showDemote && (
											<button
												className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-black"
												title="Demote"
													onClick={() => void onDemote(m.id)}
											>
												<RiArrowDownSLine size={20} />
											</button>
										)}
										{showRemove && (
											<button
												className="flex h-9 w-9 items-center justify-center rounded-md bg-danger text-black"
												title="Remove"
													onClick={() => void onRemove(m.id, m.name)}
											>
												<MdDelete size={18} />
											</button>
										)}
									</div>
								</div>
							)
							})
						)}
					</div>
				</div>
			)}
		</div>
	)
}

export default AdminView
