import { useAppContext } from "@/context/AppContext"
import { RemoteUser, USER_CONNECTION_STATUS } from "@/types/user"
import Avatar from "react-avatar"
import { FaCrown, FaUserShield } from "react-icons/fa"

function Users() {
    const { users, currentUser } = useAppContext()

    return (
        <div className="flex min-h-[200px] flex-grow justify-center overflow-y-auto py-2">
            <div className="flex h-full w-full flex-wrap content-start items-start gap-x-2 gap-y-4 sm:gap-y-6">
                {users.map((user) => {
                    const isSelf =
                        (!!currentUser?.userId && !!user.userId && currentUser.userId === user.userId) ||
                        (!!currentUser?.username && user.username === currentUser.username)
                    return <User key={user.socketId} user={user} isSelf={isSelf} />
                })}
            </div>
        </div>
    )
}

const User = ({ user, isSelf }: { user: RemoteUser; isSelf: boolean }) => {
    const { username, status, role } = user
    const roleLabel = role === "OWNER" ? "Owner" : role === "ADMIN" ? "Admin" : "User"
    const selfLabel = isSelf ? "You" : null
    const title = `${username}${selfLabel ? ` (${selfLabel})` : ""} - ${roleLabel} - ${status === USER_CONNECTION_STATUS.ONLINE ? "online" : "offline"}`

    return (
        <div
            className="relative flex w-[92px] flex-col items-center gap-2 sm:w-[100px]"
            title={title}
        >
            <Avatar name={username} size="50" round={"12px"} title={title} />
            <p className="line-clamp-2 max-w-full break-words text-center text-xs sm:text-sm">{username}</p>
            <div className="flex h-5 items-center justify-center gap-1">
                {isSelf && (
                    <span className="inline-flex h-5 items-center rounded-md bg-primary px-2 text-[10px] font-semibold leading-none text-black">
                        You
                    </span>
                )}
                {role === "OWNER" && <FaCrown size={14} className="flex-shrink-0 text-primary" title="Owner" />}
                {role === "ADMIN" && <FaUserShield size={14} className="flex-shrink-0 text-gray-300" title="Admin" />}
            </div>
            <div
                className={`absolute right-4 top-0 h-3 w-3 rounded-full sm:right-5 ${
                    status === USER_CONNECTION_STATUS.ONLINE
                        ? "bg-green-500"
                        : "bg-danger"
                }`}
            ></div>
        </div>
    )
}

export default Users
