import EventPage from "./pages/EventPage/EventPage";
import StaffCheckIn from "./pages/StaffCheckIn";

export default function App() {
  return window.location.pathname === "/staff/check-in" ? <StaffCheckIn /> : <EventPage />;
}
